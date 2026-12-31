import type { Question } from "@/lib/intake";

/** Renders any intake question. */
export function Field({ q, error, value }: { q: Question; error?: string; value?: string | string[] }) {
  const id = `f-${q.id}`;
  const described = [q.hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  const label = <>{q.label}{!q.required && <span className="hint"> (optional)</span>}</>;
  const extra = (
    <>
      {q.hint && <p className="hint" id={`${id}-hint`}>{q.hint}</p>}
      {error && <p className="err" id={`${id}-err`}>{error}</p>}
    </>
  );
  if (q.type === "one" || q.type === "many") {
    const options = q.type === "one" ? q.options : q.options.map((o) => ({ value: o, label: o }));
    return (
      <fieldset aria-describedby={described} data-group={q.required ? q.id : undefined}>
        <legend>{label}</legend>{extra}
        <div className="picks">
          {options.map((o) => (
            <label className="pick" key={o.value}>
              <input type={q.type === "one" ? "radio" : "checkbox"} name={q.id} value={o.value} defaultChecked={Array.isArray(value) ? value.includes(o.value) : value === o.value} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  const common = { id, name: q.id, required: q.required, maxLength: q.max, defaultValue: value as string | undefined, "aria-describedby": described, "aria-invalid": error ? true : undefined };
  return (
    <div className="field">
      <label className="q" htmlFor={id}>{label}</label>
      {q.type === "long" ? <textarea {...common} /> : (
        <input {...common} type={q.type} autoComplete={{ email: "email", name: "name", business_name: "organization", website: "url" }[q.id]} />
      )}
      {extra}
    </div>
  );
}

/** Hidden from people. Bots fill it in and give themselves away. */
export const Trap = () => <div className="trap" aria-hidden="true"><label>Fax<input name="company_fax" tabIndex={-1} autoComplete="off" /></label></div>;
