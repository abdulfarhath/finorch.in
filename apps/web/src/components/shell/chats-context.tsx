"use client";

import { createContext } from "react";
import type { ChatRow } from "./ChatsPanel";

/** U4: the recent chats of the shell data (polled by AppFrame), for the chat header's "previous chats" popover. */
export const ShellChatsContext = createContext<readonly ChatRow[]>([]);
