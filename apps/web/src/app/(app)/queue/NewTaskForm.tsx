"use client";

import { useActionState, useEffect, useRef } from "react";
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage } from "@/components/ui/field";
import { newTask, type QueueResult } from "./actions";

type Options = { clients: { id: string; name: string }[]; subagents: { id: string; name: string; agentName: string }[] };

const selectCls = "h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm aria-invalid:border-red";

function SelectField({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-48 flex-1 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        name={id}
        required
        defaultValue=""
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={selectCls}
      >
        {children}
      </select>
      {error && (
        <p id={`${id}-error`} className="flex items-center gap-1 text-xs text-red">
          <CircleAlert aria-hidden className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

/** New task: client × sub-agent × due date. Opened with N; the client select gets focus. */
export function NewTaskForm({ options, onDone }: { options: Options; onDone: (msg: string) => void }) {
  const [state, action, pending] = useActionState<QueueResult, FormData>(newTask, {});
  const formRef = useRef<HTMLFormElement>(null);
  const err = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      onDone("Task added.");
    }
  }, [state, onDone]);

  if (options.clients.length === 0 || options.subagents.length === 0) {
    return (
      <p className="rounded-xl border bg-surface p-4 text-sm text-text-dim">
        {options.clients.length === 0 ? (
          <>A task needs a client. <Link href="/clients" className="underline underline-offset-2">Add a client</Link> first.</>
        ) : (
          <>A task needs a sub-agent. <Link href="/" className="underline underline-offset-2">Ask the Orchestrator</Link> to teach one.</>
        )}
      </p>
    );
  }

  return (
    <form
      ref={formRef}
      action={action}
      noValidate
      aria-labelledby="new-task-heading"
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4"
    >
      <h2 id="new-task-heading" className="font-medium">
        New task
      </h2>
      <div className="flex flex-wrap items-start gap-3">
        <SelectField id="clientId" label="Client" error={err.clientId}>
          <option value="" disabled>
            Choose a client
          </option>
          {options.clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField id="subagentId" label="Sub-agent" error={err.subagentId}>
          <option value="" disabled>
            Choose a sub-agent
          </option>
          {options.subagents.map((s) => (
            <option key={s.id} value={s.id}>
              {s.agentName} · {s.name}
            </option>
          ))}
        </SelectField>
        <div className="min-w-40">
          <Field id="dueAt" type="date" label="Due date" hint="Optional." error={err.dueAt} />
        </div>
        <Button type="submit" variant="primary" disabled={pending} className="mt-6.5">
          {pending ? "Adding…" : "Add task"}
        </Button>
      </div>
      <FormMessage error={state.error} />
    </form>
  );
}
