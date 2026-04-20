import { createFileRoute } from "@tanstack/react-router";
import { ChatApp } from "@/components/chat/ChatApp";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Bhavya AI — Chat with multiple AI models" },
      {
        name: "description",
        content:
          "Bhavya AI: a modern AI chat with streaming, markdown, code highlighting, and multiple models including Gemini, GPT-5, Llama, and Mixtral.",
      },
      { property: "og:title", content: "Bhavya AI" },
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
