import { ArrowUp, Sparkles } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { Button } from "@/components/ui/button";

// Home = Orchestrator chat (A-05). Chat is wired in B7.1; this is the shell only.
export default function HomePage() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-6 px-6 pt-24">
      <AgentAvatar icon={Sparkles} size="lg" label="Orchestrator" />
      <div className="text-center">
        <h1 className="text-3xl font-semibold">What should we get done?</h1>
        <p className="mt-2 text-text-dim">Ask for a task. I find the right agent, or learn it with you.</p>
      </div>
      <form className="w-full rounded-xl border border-border-strong bg-surface p-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-purple-bright">
        <label htmlFor="ask" className="sr-only">
          Message the Orchestrator
        </label>
        <textarea
          id="ask"
          rows={3}
          placeholder="Ask anything, for example: do GST registration for a client"
          className="w-full resize-none bg-transparent text-sm focus-visible:outline-none"
        />
        <div className="flex items-center justify-end gap-3">
          <p className="text-xs text-text-dim">Chat is not connected yet.</p>
          <Button type="submit" variant="primary" size="icon" disabled aria-label="Send">
            <ArrowUp aria-hidden />
          </Button>
        </div>
      </form>
    </div>
  );
}
