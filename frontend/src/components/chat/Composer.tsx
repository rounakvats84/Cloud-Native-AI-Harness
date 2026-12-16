import { useEffect, useRef, type KeyboardEvent } from "react";

interface ComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  onStop: () => void;
  disabled: boolean;
  isRunning: boolean;
  isCancelling: boolean;
}

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  disabled,
  isRunning,
  isCancelling,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  const trimmed = value.trim();
  const canSend = !disabled && !isRunning && trimmed.length > 0;

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  return (
    <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-gradient-to-t from-surface via-surface to-transparent dark:from-dark-surface dark:via-dark-surface">
      <div className="mx-auto w-full max-w-[760px]">
        <div className="relative flex items-end gap-2 rounded-lg border border-border-hairline bg-surface p-2.5 shadow-[0_4px_18px_rgba(28,27,25,0.05)] focus-within:border-terracotta/45 focus-within:ring-2 focus-within:ring-terracotta/15 transition-all duration-state-change dark:border-dark-border-hairline dark:bg-dark-surface-elevated dark:shadow-[0_6px_24px_rgba(0,0,0,0.3)] dark:focus-within:border-terracotta/50">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            data-testid="composer-input"
            placeholder={
              disabled
                ? "Create or select a workspace to start..."
                : "Message the harness..."
            }
            className="max-h-[180px] min-h-[28px] flex-1 resize-none bg-transparent px-1.5 py-1 text-body-md text-on-surface placeholder:text-text-subtle focus:outline-none disabled:opacity-50 dark:text-dark-on-surface dark:placeholder:text-dark-text-muted"
          />

          {/* Single Bottom-Right Dynamic Action Button (3 States — NEVER Send & Stop side-by-side) */}
          {isRunning ? (
            <button
              type="button"
              onClick={onStop}
              disabled={isCancelling}
              data-testid="composer-stop-btn"
              title="Stop run"
              aria-label="Stop running job"
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-terracotta bg-terracotta-tint text-terracotta hover:bg-terracotta/15 transition-all duration-state-change dark:bg-dark-terracotta-tint ${
                isCancelling ? "opacity-60 animate-pulse cursor-wait" : ""
              }`}
            >
              <span className="h-3 w-3 rounded-[3px] bg-terracotta" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              data-testid="composer-send-btn"
              title="Send prompt"
              aria-label="Send prompt"
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-state-change ${
                canSend
                  ? "bg-terracotta text-on-primary hover:bg-terracotta-hover cursor-pointer"
                  : "bg-text-subtle/50 text-on-primary cursor-not-allowed dark:bg-dark-neutral-muted dark:text-dark-text-muted"
              }`}
            >
              <span className="material-symbols-outlined text-[19px]">
                arrow_upward
              </span>
            </button>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between px-1 text-label-xs text-text-subtle dark:text-dark-text-muted">
          <span>Enter to send · Shift+Enter for new line</span>
          <span className="font-mono text-[10.5px]">
            tools: list · read · write · edit · delete · run
          </span>
        </div>
      </div>
    </div>
  );
}
