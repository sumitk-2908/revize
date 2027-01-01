"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, X, Upload, ClipboardList } from "lucide-react";
import { documentHref } from "@/components/layout/utils";
import { useSubjects, getIsNonModuleSubject } from "@/app/hooks/useSubjects";
import { useUpload } from "@/app/context/UploadContext";
import { useAuth } from "@/app/context/AuthContext";
import UploadProgressBar from "@/components/ui/UploadProgressBar";
import SubjectCombobox from "@/components/ui/SubjectCombobox";
import { InlineSpinner } from "@/components/layout/SharedLayouts";
import { ALLOWED_TYPES_LABEL, UPLOAD_ACCEPT } from "@/app/lib/file-types";

const selectClassName = "motion-focus h-11 w-full appearance-none rounded-xl border border-border bg-background pr-9 pl-3 text-xs text-foreground outline-none disabled:cursor-not-allowed disabled:opacity-50";
const selectChevronClassName = "pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted";

export const UploadModal = () => {
  const {
    showUploadForm, setShowUploadForm, uploadSubject, setUploadSubject,
    uploadModule, setUploadModule, uploadCategory, setUploadCategory,
    uploadTitle, setUploadTitle, file, setFile, uploadState,
    uploadProgress, uploadErrorMsg, duplicateDocument, handleUpload,
    fulfilsRequestTitle
  } = useUpload();
  const { isAdmin } = useAuth();
  const { data: subjects = [] } = useSubjects();

  return (
    <Dialog.Root open={showUploadForm} onOpenChange={setShowUploadForm}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-modal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm" />
        <Dialog.Content className="motion-modal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] fixed top-[50%] left-[50%] z-[100] max-h-dvh w-[calc(100%-2rem)] max-w-lg translate-[-50%] overflow-y-auto rounded-3xl border border-border bg-surface p-6 shadow-2xl">
          <div className="mb-6 flex items-center justify-between">
            <Dialog.Title className="text-lg font-extrabold text-foreground">{isAdmin ? "Admin Database Upload" : "Student Contribution"}</Dialog.Title>
            <Dialog.Close asChild><button aria-label="Close" className="text-muted transition-opacity hover:opacity-80"><X size={20} /></button></Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">Upload a document to the portal.</Dialog.Description>
          {fulfilsRequestTitle && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-primary/20 bg-primary/5 p-3">
              <ClipboardList size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
              <p className="text-xs leading-5 font-semibold text-foreground">
                Answering the request
                <span className="font-extrabold"> &ldquo;{fulfilsRequestTitle}&rdquo;</span>
                <span className="block font-medium text-muted">It is marked fulfilled once this upload is approved.</span>
              </p>
            </div>
          )}
          <form onSubmit={handleUpload} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="upload-subject" className="mb-1 block text-xs font-bold text-muted">Subject</label>
                <SubjectCombobox
                  id="upload-subject"
                  subjects={subjects}
                  value={uploadSubject}
                  onChange={setUploadSubject}
                  disabled={uploadState === "uploading" || uploadState === "processing"}
                />
              </div>
              <div>
                <label htmlFor="upload-module" className="mb-1 block text-xs font-bold text-muted">Module</label>
                <div className="relative">
                  <select
                    id="upload-module"
                    value={uploadModule}
                    onChange={(e) => setUploadModule(Number(e.target.value))}
                    disabled={uploadCategory === "syllabus" || getIsNonModuleSubject(subjects, uploadSubject)}
                    className={selectClassName}
                  >
                    {[1, 2, 3, 4, 5].map(m => <option key={m} value={m}>Module {m}</option>)}
                  </select>
                  <ChevronDown size={14} className={selectChevronClassName} aria-hidden="true" />
                </div>
              </div>
            </div>
            <div>
              <label htmlFor="upload-title" className="mb-1 block text-xs font-bold text-muted">Title</label>
              <input id="upload-title" required type="text" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} className="motion-focus h-11 w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none" />
            </div>
            <div>
              <label htmlFor="upload-category" className="mb-1 block text-xs font-bold text-muted">Category</label>
              <div className="relative">
                <select id="upload-category" value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value)} className={selectClassName}>
                  <option value="notes">Notes</option>
                  <option value="pyq">PYQ</option>
                  <option value="tutorial_sheet">Tutorial</option>
                  <option value="syllabus">Syllabus</option>
                </select>
                <ChevronDown size={14} className={selectChevronClassName} aria-hidden="true" />
              </div>
            </div>
            <div>
              <label htmlFor="upload-file" className="mb-1 block text-xs font-bold text-muted">File upload</label>
              <div className="relative flex items-center justify-center rounded-xl border-2 border-dashed border-border bg-surface-hover p-6 transition-colors hover:border-primary/50 hover:bg-surface">
                <div className="text-center">
                  <Upload className="mx-auto mb-2 size-6 text-muted" />
                  <p className="text-sm font-semibold text-foreground">{file ? file.name : "Choose a file or drag & drop it here"}</p>
                  <p id="upload-file-types" className="mt-1 text-xs text-muted">{ALLOWED_TYPES_LABEL}</p>
                </div>
                <input id="upload-file" required type="file" accept={UPLOAD_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" disabled={uploadState === "uploading" || uploadState === "processing"} aria-describedby="upload-file-types" />
              </div>
            </div>
            <UploadProgressBar
              state={uploadState}
              progress={uploadProgress}
              fileName={file?.name}
              errorMessage={uploadErrorMsg}
              existingDocumentHref={duplicateDocument ? documentHref(duplicateDocument) : undefined}
            />
            <button type="submit" disabled={!file || uploadState === "uploading" || uploadState === "processing" || uploadState === "success"} className="motion-hover motion-active flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50">{(uploadState === "uploading" || uploadState === "processing") ? <><InlineSpinner label="Processing upload" size={16} /> Processing</> : "Publish Resource"}</button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
