"use client";
/** @jsxRuntime automatic */

import type { TextData } from "../schemas";
import { Btn, type RendererProps } from "../ui";
import { Text } from "./data";

// M5 D3: the text card of a taught rule gets [forget] (an approved rule) or [keep this] (a rule proposed from a hint).
// A wrapper, so the text renderer (renderers/data.tsx) stays as it is.
export function TextWithMemory({ data, onAction }: RendererProps<TextData>) {
  const m = data.memory;
  if (!m) return <Text data={data} onAction={onAction} />;
  return (
    <div>
      <Text data={data} onAction={onAction} />
      <div className="btns">
        {m.ask === "keep" ? (
          <>
            <Btn primary onClick={() => onAction({ type: "memory_keep", memoryId: m.memoryId })}>keep this</Btn>
            <Btn onClick={() => onAction({ type: "memory_forget", memoryId: m.memoryId })}>forget</Btn>
          </>
        ) : (
          <Btn onClick={() => onAction({ type: "memory_forget", memoryId: m.memoryId })}>forget</Btn>
        )}
      </div>
    </div>
  );
}
