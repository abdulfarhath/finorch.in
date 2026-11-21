import { extensionId } from "@/lib/extension-id";
import { loadThread } from "@/lib/orchestrator-chat";
import { withRequestUser } from "@/lib/session";
import { Chat } from "./chat/Chat";

// Home = Orchestrator chat (A-05). The thread is read from the DB on every request (R13).
export default async function HomePage() {
  const thread = await withRequestUser((tx) => loadThread(tx));
  return <Chat thread={thread} extensionId={extensionId()} />;
}
