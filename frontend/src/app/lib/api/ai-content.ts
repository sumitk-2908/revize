import { api } from "./core";
import type { DocumentAiContent } from "../document-types";

export type AiContentKind = "summary" | "flashcards" | "quiz";

export type AiContentDocument = {
    id: number;
    title: string;
    status: string | null;
    has_content_text: boolean;
};

export type AiContentResponse = {
    document: AiContentDocument;
    llm_configured: boolean;
    versions: DocumentAiContent[];
};

export type AiContentMutationResponse = {
    message: string;
    version: DocumentAiContent;
};

export type AiTriageSuggestion = {
    suggested_subject: string | null;
    suggested_module: number | null;
    suggested_category: string | null;
    suggested_tags: string[];
    confidence: number;
    reasoning: string;
    model: string;
    created_at: string;
    sampled: boolean;
};

export type AiTriageStatus = {
    enabled: boolean;
    configured: boolean;
    has_text: boolean;
    partial: boolean;
    pages_total: number | null;
    pages_with_text: number | null;
    unreadable_pages: number[] | null;
    ocr_confidence: number | null;
    index_status: "ready" | "pending" | "failed" | "unavailable" | "approval_required" | "missing_text";
    source_current: boolean | null;
    duplicates: { id: number; title: string; reasons: string[] }[];
    suggestion: AiTriageSuggestion | null;
};

function rethrow(error: unknown, fallback: string): never {
    const detail = (error as { response?: { data?: { detail?: unknown } } }).response?.data?.detail;
    throw new Error(typeof detail === "string" ? detail : fallback);
}

export const getAiContent = async (documentId: number, signal?: AbortSignal): Promise<AiContentResponse> => {
    try {
        const response = await api.get(`/api/v1/documents/${documentId}/ai-content`, { signal });
        return response.data;
    } catch (error: unknown) {
        return rethrow(error, "Failed to load AI content.");
    }
};

// Preserve the idempotency key across lost responses and in-progress replays.
const pending = new Map<string, string>();

export const generateAiContent = async (
    documentId: number,
    kind: AiContentKind,
): Promise<AiContentMutationResponse> => {
    const key = `${documentId}:${kind}`;
    const id = pending.get(key) ?? crypto.randomUUID();
    pending.set(key, id);
    try {
        const response = await api.post(`/api/v1/documents/${documentId}/ai-content/generate`, {
            kind, client_request_id: id,
        });
        if (response.status === 202) throw new Error("Generation is still in progress. Try again shortly.");
        pending.delete(key);
        return response.data;
    } catch (error: unknown) {
        const status = (error as { response?: { status?: number } }).response?.status;
        if (status && (status < 500 || status === 502)) pending.delete(key);
        if (error instanceof Error && !("isAxiosError" in error)) throw error;
        return rethrow(error, "Failed to generate AI content. Retry to check this request.");
    }
};

export const publishAiContent = async (
    documentId: number,
    kind: AiContentKind,
    version: number,
): Promise<AiContentMutationResponse> => {
    try {
        const response = await api.post(`/api/v1/documents/${documentId}/ai-content/publish`, { kind, version });
        return response.data;
    } catch (error: unknown) {
        return rethrow(error, "Failed to publish AI content.");
    }
};

export const deleteAiContentDraft = async (
    documentId: number,
    kind: AiContentKind,
    version: number,
): Promise<{ message: string }> => {
    try {
        const response = await api.delete(`/api/v1/documents/${documentId}/ai-content/${version}`, { params: { kind } });
        return response.data;
    } catch (error: unknown) {
        return rethrow(error, "Failed to delete AI content draft.");
    }
};

export const getAiTriageStatus = async (documentId: number, signal?: AbortSignal): Promise<AiTriageStatus> => {
    try {
        const response = await api.get(`/api/v1/documents/${documentId}/ai-content/triage`, { signal });
        return response.data;
    } catch (error: unknown) {
        return rethrow(error, "Failed to load triage and index status.");
    }
};

export const requestAiTriage = async (documentId: number): Promise<{ message: string }> => {
    const key = `${documentId}:triage`;
    const id = pending.get(key) ?? crypto.randomUUID();
    pending.set(key, id);
    try {
        const response = await api.post(`/api/v1/documents/${documentId}/ai-content/triage`, {
            client_request_id: id,
        });
        if (response.status === 202) {
            return { message: "Triage is still in progress. Try again shortly." };
        }
        pending.delete(key);
        return response.data;
    } catch (error: unknown) {
        const status = (error as { response?: { status?: number } }).response?.status;
        if (status && (status < 500 || status === 502)) pending.delete(key);
        return rethrow(error, "Failed to generate triage suggestions. Retry to check this request.");
    }
};

export const reextractAiContent = async (documentId: number): Promise<{ message: string }> => {
    try {
        const response = await api.post(`/api/v1/documents/${documentId}/ai-content/re-extract`, {});
        return response.data;
    } catch (error: unknown) {
        return rethrow(error, "Failed to re-extract document text.");
    }
};
