'use client'
import { WritingDesk } from '@/components/sixu/writing-desk'
import { ChatHeader } from './chat-header'
import { ChatInput } from "./chat-input";
import ChatContent from "./chat-content";
import { ClipboardListener } from "./clipboard-listener";
import useChatStore from '@/stores/chat'

export default function Chat() {
  const empty = useChatStore(state => state.chats.length === 0)
  return <div id="record-chat" data-empty={empty} className="flex-col flex-1 flex relative overflow-x-hidden items-center h-full overflow-hidden">
    <ChatHeader />
    <ChatContent />
    <ClipboardListener />
    <ChatInput />
    <WritingDesk compact />
  </div>
}
