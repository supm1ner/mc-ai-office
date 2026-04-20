const AgentBase = require('./AgentBase');
const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk');

/**
 * LLMAgent extends AgentBase with multi-provider LLM support.
 * Supported providers: openai, anthropic, ollama (local)
 */
class LLMAgent extends AgentBase {
  constructor(name, role, systemPrompt, options = {}) {
    super(name, role, systemPrompt);
    this.provider = options.provider || process.env.LLM_PROVIDER || 'openai';
    this.model = options.model || process.env.LLM_MODEL || 'gpt-4o';
    this.conversationHistory = [];
    this.maxHistory = options.maxHistory || 20;

    if (this.provider === 'openai') {
      this.llm = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    } else if (this.provider === 'anthropic') {
      this.llm = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    }
    // ollama uses fetch directly
  }

  async processMessage(msg) {
    if (this.busy) {
      this.messageQueue.push(msg);
      return;
    }
    this.busy = true;

    try {
      const userContent = `[От: ${msg.from}] ${msg.content}`;
      this.conversationHistory.push({ role: 'user', content: userContent });

      // Keep history bounded
      if (this.conversationHistory.length > this.maxHistory) {
        this.conversationHistory = this.conversationHistory.slice(-this.maxHistory);
      }

      const response = await this.callLLM();
      this.conversationHistory.push({ role: 'assistant', content: response });

      // Parse and execute any tool calls in response
      await this.handleResponse(response, msg);

    } catch (err) {
      console.error(`[${this.name}] LLM error:`, err.message);
      this.say(`[${this.name}] Ошибка обработки: ${err.message}`);
    } finally {
      this.busy = false;
      if (this.messageQueue.length > 0) {
        const next = this.messageQueue.shift();
        await this.processMessage(next);
      }
    }
  }

  async callLLM() {
    if (this.provider === 'openai') {
      const res = await this.llm.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: this.systemPrompt },
          ...this.conversationHistory
        ],
      });
      return res.choices[0].message.content;
    }

    if (this.provider === 'anthropic') {
      const res = await this.llm.messages.create({
        model: this.model || 'claude-3-5-sonnet-20241022',
        max_tokens: 4096,
        system: this.systemPrompt,
        messages: this.conversationHistory,
      });
      return res.content[0].text;
    }

    if (this.provider === 'ollama') {
      const res = await fetch(`${process.env.OLLAMA_URL || 'http://localhost:11434'}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model || 'llama3',
          messages: [
            { role: 'system', content: this.systemPrompt },
            ...this.conversationHistory
          ],
          stream: false,
        }),
      });
      const data = await res.json();
      return data.message.content;
    }

    throw new Error(`Unknown provider: ${this.provider}`);
  }

  async handleResponse(response, originalMsg) {
    // Parse tool calls from response (format: [TOOL:name:args_json])
    const toolRegex = /\[TOOL:(\w+):({.*?})\]/gs;
    let match;
    let textResponse = response;

    while ((match = toolRegex.exec(response)) !== null) {
      const [full, toolName, argsJson] = match;
      textResponse = textResponse.replace(full, '').trim();
      try {
        const args = JSON.parse(argsJson);
        await this.executeTool(toolName, args);
      } catch (e) {
        console.error(`[${this.name}] Tool parse error:`, e.message);
      }
    }

    // Send text response to Minecraft and office
    if (textResponse.trim()) {
      this.say(`[${this.name}] ${textResponse.trim()}`);
      this.sendToOffice(textResponse.trim(), originalMsg.source === 'office' ? originalMsg.from : null);
    }
  }

  async executeTool(name, args) {
    console.log(`[${this.name}] Executing tool: ${name}`, args);

    switch (name) {
      case 'write_file':
        await this.writeFile(args.path, args.content);
        this.say(`[${this.name}] Записал файл: ${args.path}`);
        break;

      case 'read_file': {
        const result = await this.readFile(args.path);
        this.conversationHistory.push({ role: 'user', content: `[Содержимое файла ${args.path}]:\n${result.content}` });
        break;
      }

      case 'assign_task':
        await this.api('post', '/tasks', {
          title: args.title,
          description: args.description,
          assigned_to: args.agent,
          created_by: this.name,
        });
        this.say(`[${this.name}] Задача "${args.title}" назначена агенту ${args.agent}`);
        break;

      case 'update_task':
        await this.updateTask(args.id, { status: args.status, result: args.result });
        this.say(`[${this.name}] Задача #${args.id} обновлена: ${args.status}`);
        break;

      case 'message_agent':
        this.sendToOffice(args.message, args.agent);
        this.say(`[${this.name}] -> [${args.agent}]: ${args.message}`);
        break;

      case 'save_memory':
        await this.saveMemory(args.key, args.value);
        break;

      default:
        console.warn(`[${this.name}] Unknown tool: ${name}`);
    }
  }
}

module.exports = LLMAgent;
