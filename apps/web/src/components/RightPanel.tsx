"use client";

import { Activity, Clock, UserRound } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** Right panel: Needs you · Running · Recent (docs/09 §1). Live data is wired in B7.8. */
export function RightPanel() {
  return (
    <aside aria-labelledby="activity-heading" className="hidden w-80 shrink-0 flex-col gap-3 border-l bg-surface p-4 lg:flex">
      <h2 id="activity-heading" className="text-base font-semibold">
        Activity
      </h2>
      <Tabs defaultValue="needs-you" className="flex flex-col gap-3">
        <TabsList aria-label="Activity filter">
          <TabsTrigger value="needs-you" className="data-[state=active]:text-amber">
            <span className="inline-flex items-center gap-1.5">
              <UserRound aria-hidden className="size-3.5" /> Needs you
            </span>
          </TabsTrigger>
          <TabsTrigger value="running" className="data-[state=active]:text-green">
            <span className="inline-flex items-center gap-1.5">
              <Activity aria-hidden className="size-3.5" /> Running
            </span>
          </TabsTrigger>
          <TabsTrigger value="recent">
            <span className="inline-flex items-center gap-1.5">
              <Clock aria-hidden className="size-3.5" /> Recent
            </span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="needs-you" className="text-sm text-text-dim">
          Nothing needs you right now.
        </TabsContent>
        <TabsContent value="running" className="text-sm text-text-dim">
          No runs in progress.
        </TabsContent>
        <TabsContent value="recent" className="text-sm text-text-dim">
          No recent runs.
        </TabsContent>
      </Tabs>
    </aside>
  );
}
