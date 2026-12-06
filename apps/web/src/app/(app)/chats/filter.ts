/** D-165: the /chats search: every word of `q` must be in the chat's name (case-blind). Empty `q`: all chats. */
export function filterChats<T extends { name: string }>(chats: readonly T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...chats];
  return chats.filter((c) => {
    const name = c.name.toLowerCase();
    return words.every((w) => name.includes(w));
  });
}
