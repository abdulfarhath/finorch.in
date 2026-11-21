/** Placeholder for a page whose content comes in a later build item. */
export function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-2 p-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-sm text-text-dim">{text}</p>
    </div>
  );
}
