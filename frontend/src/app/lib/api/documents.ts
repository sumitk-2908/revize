import { supabase, api } from './core';
import type { DocumentRecord, DocumentWithAnalytics, DocumentsPage } from '../document-types';

export const getDocumentsByModule = async (moduleId: number): Promise<DocumentWithAnalytics[]> => {
  const { data, error } = await supabase
    .from('documents')
    .select('*, document_analytics(upvotes, view_count, download_count)')
    .eq('module_id', moduleId)
    .eq('status', 'approved')
    .order('created_at', { ascending: false });

  if (error) {
    console.error("Fetch by Module Error:", error);
    return [];
  }
  return (data as unknown as DocumentWithAnalytics[]) || [];
};

export const getPaginatedDocumentsByModule = async (
  moduleId: number,
  page = 1,
  limit = 20,
  category?: string,
  sortBy: string = "created_at",
  subjectName?: string
): Promise<DocumentsPage> => {
  const fromIndex = (page - 1) * limit;
  const toIndex = fromIndex + limit - 1;

  let query = supabase
    .from('documents')
    .select('*, document_analytics(upvotes, view_count, download_count)', { count: 'exact' })
    .eq('module_id', moduleId)
    .eq('status', 'approved');

  if (category && category !== 'all') {
    query = query.eq('category', category);
  }

  if (subjectName) {
    query = query.ilike('subject', subjectName);
  }

  const needsAnalyticsSort = sortBy === 'upvotes' || sortBy === 'download_count';
  if (!needsAnalyticsSort) {
    query = query.order(sortBy || 'created_at', { ascending: false });
  }

  // Ordering an embedded relation does not reliably reorder the parent document
  // rows in PostgREST. For analytics sorts, sort the filtered module result by
  // the embedded scalar first and paginate that stable order afterward.
  const { data: rawData, count, error } = needsAnalyticsSort
    ? await query
    : await query.range(fromIndex, toIndex);

  if (error) {
    if (error.code !== 'PGRST103') {
      console.error("Fetch Paginated Error:", error);
    }
    return { data: [], nextCursor: null, total: 0 };
  }

  const sortedData = needsAnalyticsSort
    ? [...(rawData || [])]
      .sort((a, b) => {
        const aAnalytics = Array.isArray(a.document_analytics) ? a.document_analytics[0] : a.document_analytics;
        const bAnalytics = Array.isArray(b.document_analytics) ? b.document_analytics[0] : b.document_analytics;
        const analyticsDifference = (bAnalytics?.[sortBy] || 0) - (aAnalytics?.[sortBy] || 0);
        return analyticsDifference || String(b.created_at || '').localeCompare(String(a.created_at || ''));
      })
      .slice(fromIndex, toIndex + 1)
    : rawData || [];
  const hasMore = count ? fromIndex + sortedData.length < count : false;
  return {
    data: sortedData as unknown as DocumentWithAnalytics[],
    nextCursor: hasMore ? page + 1 : null,
    total: count || 0
  };
};

export async function getModuleCategoryCounts(
  moduleId: number,
  subjectName: string,
  completeList?: Pick<DocumentRecord, "category">[],
) {
  const counts = { all: 0, notes: 0, pyq: 0, tutorial_sheet: 0, syllabus: 0 };
  function tally(rows: Pick<DocumentRecord, "category">[]) {
    for (const { category } of rows) {
      counts.all++;
      if (category === "notes" || category === "pyq" || category === "tutorial_sheet" || category === "syllabus") {
        counts[category]++;
      }
    }
  }

  if (completeList) {
    tally(completeList);
    return counts;
  }

  // Filtered or paginated results omit other categories. Read only category
  // values in stable order, respecting the server's maximum response size.
  do {
    const { data, count, error } = await supabase
      .from("documents")
      .select("category", { count: "exact" })
      .eq("module_id", moduleId)
      .eq("status", "approved")
      .ilike("subject", subjectName)
      .order("id")
      .range(counts.all, counts.all + 999);
    if (error || !data) return null;
    tally(data);
    if (count === null || counts.all >= count || !data.length) return counts;
  } while (true);
}

export interface SearchOptions {
  query?: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  category?: string;
  subject?: string;
  signal?: AbortSignal;
}

export const searchDocuments = async (options: SearchOptions = {}) => {
  const {
    query = "",
    page = 1,
    limit = 20,
    sortBy = "created_at",
    sortOrder = "desc",
    category,
    subject,
    signal,
  } = options;

  const params = new URLSearchParams({
    page: page.toString(),
    limit: limit.toString(),
    sort_by: sortBy,
    sort_order: sortOrder,
  });

  if (query) params.append("query", query);
  if (category) params.append("category", category);
  if (subject) params.append("subject", subject);

  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/v1/documents/search?${params.toString()}`, { signal });
    if (!response.ok) {
      throw new Error(`Search failed: ${response.statusText}`);
    }
    const result = await response.json();
    return {
      data: (result.data as unknown as DocumentWithAnalytics[]) || [],
      totalPages: result.totalPages || 0,
      totalItems: result.totalItems || 0,
      aborted: false,
    };
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      return { data: [], totalPages: 0, totalItems: 0, aborted: true };
    }
    console.error("FastAPI Search Error:", error);
    return { data: [], totalPages: 0, totalItems: 0, aborted: false };
  }
};

export type UploadState = "idle" | "uploading" | "processing" | "success" | "error";

export type DuplicateDocument = {
  id: number;
  title: string;
  subject?: string | null;
  module_id?: number | null;
  category?: string | null;
  slug?: string | null;
  status?: string | null;
};

export type DuplicateUploadError = Error & {
  code: "duplicate_upload";
  existingDocument?: DuplicateDocument;
};

export const uploadWithProgress = (
  endpointUrl: string,
  formData: FormData,
  token: string,
  onProgress: (progress: number) => void,
  onStateChange: (state: UploadState) => void
): Promise<unknown> => {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpointUrl, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    // Office files may be up to 75MB; 2 minutes was not enough headroom for a
    // slow upstream link plus the server-side validation and R2 write.
    xhr.timeout = 300000;
    xhr.ontimeout = () => {
      onStateChange("error");
      reject(new Error("Upload timed out. Please try again."));
    };

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const percentComplete = Math.round((event.loaded / event.total) * 100);

        if (percentComplete >= 100) {
          onProgress(99);
          onStateChange("processing");
        } else {
          onProgress(percentComplete);
        }
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        onStateChange("success");
        resolve(JSON.parse(xhr.responseText));
      } else {
        onStateChange("error");
        let errorMsg = xhr.status === 413
          ? "This file is too large. Choose a smaller file and try again."
          : "The server couldn’t accept your upload. Try again in a few minutes.";
        let duplicateError: DuplicateUploadError | null = null;
        try {
          const response = JSON.parse(xhr.responseText);
          const detail = response.detail;
          if (xhr.status === 409 && detail?.code === "duplicate_upload") {
            errorMsg = detail.message;
            duplicateError = Object.assign(new Error(errorMsg), {
              code: "duplicate_upload" as const,
              existingDocument: detail.existing_document,
            });
          } else {
            errorMsg = typeof detail === "string" ? detail : detail?.message || errorMsg;
          }
        } catch (e) { }
        reject(duplicateError || new Error(errorMsg));
      }
    };

    xhr.onerror = () => {
      onStateChange("error");
      reject(new Error("Network connection lost. Please check your internet."));
    };

    xhr.onabort = () => {
      onStateChange("error");
      reject(new Error("Upload was manually aborted."));
    };

    onStateChange("uploading");
    xhr.send(formData);
  });
};

export const uploadDocument = async (
  formData: FormData,
  onProgress: (percent: number) => void,
  onStateChange: (state: UploadState) => void
) => {
  try {
    let { data: { session } } = await supabase.auth.getSession();

    if (session?.expires_at && (session.expires_at * 1000) - Date.now() < 60000) {
      const { data } = await supabase.auth.refreshSession();
      session = data.session;
    }

    const endpoint = `${process.env.NEXT_PUBLIC_API_URL}/api/v1/documents/upload/`;

    const response = await uploadWithProgress(
      endpoint,
      formData,
      session?.access_token || '',
      onProgress,
      onStateChange
    );

    return response;
  } catch (error) {
    console.error("UPLOAD CRASH:", error);
    throw error;
  }
};

export const deleteDocument = async (documentId: number) => {
  try {
    const response = await api.delete(`/api/v1/documents/${documentId}`);
    return response.data;
  } catch (error: unknown) {
    const err = error as { response?: { data?: { detail?: string } } };
    console.error("FastAPI Delete Error:", err.response?.data || error);
    throw new Error(err.response?.data?.detail || "Failed to delete document via FastAPI.");
  }
};

export async function resubmitDocument(
  documentId: number,
  formData: FormData,
  token: string
) {
  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/v1/documents/${documentId}/resubmit`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.detail || "Failed to resubmit document");
  }

  return response.json();
}
