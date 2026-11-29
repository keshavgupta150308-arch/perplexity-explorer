# LLM Playground

A real-time, interactive exploration studio and developer playground for testing Large Language Models, prompt techniques, and token economics.

Inspired by [llm-playground-newton-64f0.vercel.app](https://llm-playground-newton-64f0.vercel.app/).

---

## 🌟 Key Features

### 1. Interactive Parameter Control
- **Dynamic Model Selection**: Connects directly to Groq Cloud API (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, `deepseek-r1-distill-llama-70b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, and more).
- **Sampling Temperature**: Range $0.0$ to $2.0$ for deterministic greedy selection vs. high-entropy creative exploration.
- **Max Tokens Budget**: Controls maximum generation budget ($50$ to $2048$ tokens).
- **Stop Sequences**: Define custom stop words to halt completion immediately.
- **System Instructions**: Set persona and constraints.
- **Capability Gating**: Automatically enables/disables Reasoning (Chain-of-Thought) and Web Search based on the selected model architecture.

### 2. Live Chat Transcript & Deep Inspection
- **Exact Request JSON**: Inspect the full JSON payload POSTed to the `/chat/completions` endpoint.
- **Real-Time Reasoning Stream**: DeepSeek & GPT-OSS thinking tokens streamed into a live collapsible accordion that auto-collapses on first answer token.
- **Rich Markdown Formatting**: Headings, lists, bold text, inline code, and syntax-highlighted code blocks with 1-click copy buttons.
- **Web Search Source Cards**: Live citations with direct URL links and domain badges.

### 3. Prompt Analysis Engine (Zero-Shot, One-Shot, Few-Shot)
- Real-time client-side prompt analysis that categorizes prompts into:
  - `ZERO-SHOT`
  - `ONE-SHOT`
  - `FEW-SHOT (N)`
- Detection of advanced prompt techniques:
  - **Chain-of-Thought**: `"think step by step"` / `"let's think"`
  - **Role Prompting**: `"you are an expert..."` / `"act as..."`
  - **Negative Constraints**: `"do not..."` / `"never..."` / `"avoid..."`
  - **Format Constraints**: `"JSON"`, `"table"`, `"bullet points"`
- Explanatory "Why" inspection list highlighting matched text patterns.

### 4. Performance & Token Economics
- **Time to First Token (TTFT)**: Real milliseconds measurement to first output token.
- **Total Duration**: End-to-end latency in seconds.
- **Throughput (TPS)**: Real generation throughput in tokens per second.
- **Token Quota Tracker**: Accurate breakdown of Input, Reasoning, Output, and Total tokens alongside remaining rate-limit quotas.

### 5. Multi-Language Code Generator
- Generates 1-click copyable code snippets matching current prompt & hyperparameters:
  - **cURL** terminal command
  - **Python** (OpenAI SDK pointed at Groq)
  - **JavaScript** (Modern browser/Node.js Fetch streaming)

---

## 🚀 Deployment

Deployable to Vercel with zero configuration:

```bash
vercel deploy --prod
```
