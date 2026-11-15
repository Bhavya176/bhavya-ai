# OpenChat Hub

Build a production-ready AI chat web application similar to ChatGPT with support for multiple free and open-source models.

## Core Requirements

- Create a modern, responsive web app (React + Tailwind CSS frontend, Node.js/Express or serverless backend).

- Implement a clean ChatGPT-like UI:
  - Left sidebar with chat history

  - Main chat window with user and AI messages

  - Input box with send button

  - Model selector dropdown

  - Dark/light mode toggle

## AI Model Integration

Integrate multiple FREE models via APIs:

- OpenRouter (free tier models)

- Groq API (LLaMA, Mixtral if available)

- Hugging Face Inference API

- OrcaRouter support (smart router & free tiers)

Allow users to:

- Switch models dynamically per message

- See model name in each response

- Handle fallback if a model fails

## Features

Implement the following features:

### Chat Features

- Streaming responses (real-time typing effect)

- Markdown rendering (code blocks, tables, lists)

- Syntax highlighting for code

- Copy message button

- Regenerate response button

- Edit user prompt and resend

### Memory & History

- Store chat history (localStorage or database)

- Create, rename, delete conversations

- Auto-save chats

### Advanced AI Features

- System prompt support (custom instructions)

- Temperature / max tokens controls

- Context window handling

- Prompt templates

### File & Media

- Upload and parse text files (PDF, TXT)

- Image input support (if model allows)

- Display images in chat

### Performance & UX

- Fast loading and smooth UI

- Error handling for API failures

- Loading indicators and skeleton states

## Authentication (Optional)

- Add simple login/signup (Firebase/Auth0)

- Save chats per user

## Backend Logic

- Create unified API endpoint for all model providers

- Normalize responses into one format

- Secure API keys using environment variables

- Rate limiting for free usage

## UI/UX Design

- Clean, minimal, ChatGPT-inspired design

- Smooth animations

- Mobile responsive

- Professional typography

## Deployment

- Make it deployable on Vercel/Netlify (frontend)

- Backend deployable on serverless or Node host

## Code Quality

- Modular, clean, scalable architecture

- Use reusable components

- Comment important logic

- Follow best practices

## Bonus Features

- Voice input (speech-to-text)

- Text-to-speech responses

- Export chat as PDF/Markdown

- Share chat via link

Deliver:

- Complete working codebase

- Setup instructions

- Environment variables template

- README documentation

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://bhavya-ai.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/69e129ed-f6fe-410c-8611-1e8c47e3d5fe).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
