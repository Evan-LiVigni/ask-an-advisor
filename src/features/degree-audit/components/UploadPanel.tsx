'use client';

import { useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { uploadAudit, type AuditPayload } from '@/shared/client/api';

interface Props {
  notice: string | null;
  localModel: boolean;
  onLoaded: (payload: AuditPayload, file: File | null) => void;
  onCancel?: () => void;
  /** Text for the onCancel link (default "Back to my current audit"). */
  cancelLabel?: string;
  /** Shown under the intro, e.g. the signed-in person's saved audits. */
  children?: ReactNode;
}

const field = 'mt-1 w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink placeholder:text-muted/70';

export function UploadPanel({ notice, localModel, onLoaded, onCancel, cancelLabel = 'Back to my current audit', children }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState('');
  const [planningTerm, setPlanningTerm] = useState('');
  const [coopTerms, setCoopTerms] = useState('');
  const [targetGraduation, setTargetGraduation] = useState('');
  const [international, setInternational] = useState(false);
  const [busy, setBusy] = useState<'audit' | 'sample' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const context = () => ({
    planningTerm: planningTerm.trim() || null,
    coopTerms: coopTerms.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
    targetGraduation: targetGraduation.trim() || null,
    internationalStudent: international,
    notes: null,
  });
  const contextTouched = Boolean(planningTerm.trim() || coopTerms.trim() || targetGraduation.trim() || international);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file && !pasted.trim()) {
      setError('Choose your audit file or paste its text first.');
      return;
    }
    setBusy('audit');
    setError(null);
    try {
      onLoaded(await uploadAudit({ file, text: file ? undefined : pasted, context: context() }), file);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The audit could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function loadSample() {
    setBusy('sample');
    setError(null);
    try {
      onLoaded(await uploadAudit({ sample: true, context: contextTouched ? context() : undefined }), null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The sample audit could not be loaded.');
    } finally {
      setBusy(null);
    }
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) setFile(dropped);
  }

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <form onSubmit={submit} className="mx-auto grid max-w-5xl gap-10 px-6 py-10 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <h1 className="font-display text-3xl font-bold leading-tight text-ink">Start with your degree audit</h1>
          <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-text">
            In Student Hub, open <span className="font-medium text-ink">My Degree Audit</span>, run your declared program, and save the audit as a PDF or HTML page. Every answer here is read from that file.
          </p>
          {notice && <p className="mt-4 rounded-md border border-line bg-chip px-3 py-2 text-sm text-ink">{notice}</p>}
          {children}

          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`mt-6 flex cursor-pointer flex-col items-start gap-1 rounded-lg border-2 border-dashed px-5 py-6 ${dragging ? 'border-red bg-red-wash' : 'border-line bg-panel hover:border-ink'}`}
          >
            <span className="font-medium text-ink">{file ? file.name : 'Drop your audit here, or choose a file'}</span>
            <span className="text-sm text-muted">{file ? `${Math.max(1, Math.round(file.size / 1024))} KB, ready to read` : 'PDF, HTML, or text, up to 15 MB'}</span>
            <input ref={inputRef} type="file" accept=".pdf,.html,.htm,.txt,application/pdf,text/html,text/plain" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>

          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-ink">Paste the audit text instead</summary>
            <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={8} className={`${field} font-[ui-monospace,monospace] text-xs`} placeholder="Copy everything from the audit page and paste it here." />
          </details>

          {error && (
            <p role="alert" className="mt-4 text-sm text-red-ink">
              {error}
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy !== null} className="rounded-md bg-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-60">
              {busy === 'audit' ? 'Reading your audit…' : 'Read my audit'}
            </button>
            <button type="button" onClick={loadSample} disabled={busy !== null} className="rounded-md border border-line px-4 py-2.5 text-sm text-ink hover:border-ink disabled:opacity-60">
              {busy === 'sample' ? 'Loading…' : 'Try the sample audit'}
            </button>
            {onCancel && (
              <button type="button" onClick={onCancel} className="text-sm text-muted underline underline-offset-2">
                {cancelLabel}
              </button>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <fieldset className="rounded-lg border border-line bg-panel p-5">
            <legend className="px-1 font-display text-base font-semibold text-ink">Planning details</legend>
            <p className="text-sm text-muted">The audit can't show these. They're optional and you can change them later.</p>
            <label className="mt-4 block text-sm text-ink">
              Next term you're planning
              <input value={planningTerm} onChange={(e) => setPlanningTerm(e.target.value)} className={field} placeholder="Fall 2027" />
            </label>
            <label className="mt-3 block text-sm text-ink">
              Co-op terms
              <input value={coopTerms} onChange={(e) => setCoopTerms(e.target.value)} className={field} placeholder="Spring 2027, Summer 1 2027" />
            </label>
            <label className="mt-3 block text-sm text-ink">
              Target graduation
              <input value={targetGraduation} onChange={(e) => setTargetGraduation(e.target.value)} className={field} placeholder="Taken from your audit if blank" />
            </label>
            <label className="mt-4 flex items-start gap-2.5 text-sm text-ink">
              <input type="checkbox" checked={international} onChange={(e) => setInternational(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--red)]" />
              <span>
                I'm on an F-1 or J-1 visa <span className="block text-muted">Used only to flag full-time enrollment rules for the Office of Global Services.</span>
              </span>
            </label>
          </fieldset>

          <div className="text-sm leading-relaxed text-muted">
            <p className="font-medium text-ink">How your audit is handled</p>
            <p className="mt-1">
              Your audit is an education record under FERPA. It's held in this server's memory only, never written to disk, and cleared after an hour of inactivity or when you choose Clear audit data. {localModel ? 'Answers come from an AI model running on this computer through Ollama, so your audit never leaves your machine.' : 'Your name and NUID are removed before anything is sent to the AI model.'}
            </p>
          </div>
        </div>
      </form>
    </main>
  );
}
