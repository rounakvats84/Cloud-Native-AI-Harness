import { useEffect, useState, type FormEvent } from "react";

interface WorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: { name: string; slug: string }) => Promise<void>;
}

const SLUG_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function WorkspaceModal({
  open,
  onClose,
  onSubmit,
}: WorkspaceModalProps) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setSlug("");
      setSlugTouched(false);
      setSubmitting(false);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleNameChange = (nextName: string) => {
    setName(nextName);
    if (!slugTouched) {
      setSlug(slugify(nextName));
    }
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSlug = slug.trim();
    const cleanName = name.trim() || cleanSlug;

    if (!SLUG_REGEX.test(cleanSlug)) {
      setError(
        "Slug must be 1–64 characters using only letters, numbers, hyphens, or underscores."
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({ name: cleanName, slug: cleanSlug });
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to create workspace."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[420px] rounded-lg border border-border-hairline bg-surface p-6 shadow-xl dark:border-dark-border-hairline dark:bg-dark-surface-elevated"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-workspace-title"
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-terracotta">
              create_new_folder
            </span>
            <h2
              id="create-workspace-title"
              className="text-title-md text-on-surface dark:text-dark-on-surface"
            >
              New Workspace
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-text-muted hover:text-on-surface dark:text-dark-text-muted dark:hover:text-dark-on-surface"
            aria-label="Close modal"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="ws-name"
              className="block text-label-sm text-on-surface dark:text-dark-on-surface mb-1.5"
            >
              Workspace Name
            </label>
            <input
              id="ws-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="e.g. Payments Service"
              className="w-full rounded-DEFAULT border border-border-hairline bg-surface px-3 py-2 text-body-sm text-on-surface placeholder:text-text-subtle focus:border-terracotta focus:outline-none focus:ring-1 focus:ring-terracotta/30 dark:border-dark-border-hairline dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-text-muted"
            />
          </div>

          <div>
            <label
              htmlFor="ws-slug"
              className="block text-label-sm text-on-surface dark:text-dark-on-surface mb-1.5"
            >
              Workspace Slug
            </label>
            <input
              id="ws-slug"
              type="text"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
                setError(null);
              }}
              placeholder="e.g. payments-service"
              className="w-full rounded-DEFAULT border border-border-hairline bg-surface-code/60 px-3 py-2 font-mono text-mono-sm text-on-surface placeholder:text-text-subtle focus:border-terracotta focus:outline-none focus:ring-1 focus:ring-terracotta/30 dark:border-dark-border-hairline dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-text-muted"
            />
            <p className="mt-1 text-label-xs text-text-muted dark:text-dark-text-muted">
              Used in URLs and Cloudflare R2 storage path.
            </p>
          </div>

          {error && (
            <div className="rounded-DEFAULT border border-error/25 bg-error-bg px-3 py-2 text-label-sm text-error dark:border-[#5C2B2B] dark:bg-[#2E1A1A] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-DEFAULT border border-border-hairline px-3.5 py-2 text-label-sm text-text-muted hover:text-on-surface hover:bg-surface-pill-active transition-colors duration-state-change dark:border-dark-border-hairline dark:text-dark-text-muted dark:hover:text-dark-on-surface dark:hover:bg-dark-surface-code"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !slug.trim()}
              data-testid="create-workspace-submit"
              className="rounded-DEFAULT bg-terracotta px-4 py-2 text-label-sm font-medium text-on-primary hover:bg-terracotta-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
            >
              {submitting ? "Creating..." : "Create Workspace"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
