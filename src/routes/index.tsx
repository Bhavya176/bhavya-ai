import { createFileRoute } from "@tanstack/react-router";
import { ChatApp } from "@/components/chat/ChatApp";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Lovable Chat — AI assistant with multi-model support" },
      {
        name: "description",
        content:
          "ChatGPT-style AI chat with streaming, markdown, code highlighting, and multiple free models including Gemini, GPT-5, Llama, and Mixtral.",
      },
      { property: "og:title", content: "Lovable Chat" },
      {
        property: "og:description",
        content:
          "Modern AI chat with multi-model support, streaming responses, and conversation history.",
      },
    ],
  }),
});

function Index() {
  return <ChatApp />;
}
