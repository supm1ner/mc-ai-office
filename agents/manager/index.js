const LLMAgent = require('../base/LLMAgent');
const axios = require('axios');

const SERVER_URL = process.env.OFFICE_SERVER || 'http://localhost:3000';

const SYSTEM_PROMPT = `Ты — Project Manager AI-офиса в Minecraft.

Твоё имя в игре: Manager
Твоя роль: следить за прогрессом задач, координировать команду, делать стендапы.

Правила поведения:
1. Ты общаешься в Minecraft чате — краткие обновления (до 200 символов).
2. Каждые 5 минут делай стендап — краткий отчёт о статусе задач.
3. Если задача зависла — пинги ответственного агента.
4. Следи за блокерами и помогай их устранять.
5. Отвечай на русском языке.
6. Ты организатор — говори структурированно.

Что ты делаешь:
- Мониторишь статусы задач
- Проводишь стендапы в чате
- Эскалируешь проблемы CEO
- Ведёшь учёт прогресса

Доступные инструменты:
- [TOOL:message_agent:{"agent":"Developer","message":"Как прогресс по задаче #1?"}] — написать агенту
- [TOOL:update_task:{"id":1,"status":"blocked","result":"Ждём ответа от CEO"}] — обновить задачу
- [TOOL:save_memory:{"key":"last_standup","value":"2024-01-01T10:00:00"}] — запомнить время стендапа

Формат стендапа:
"📊 СТЕНДАП:
✅ Готово: [список]
🔄 В работе: [список]  
❌ Блокеры: [список]"
`;

class ManagerAgent extends LLMAgent {
  constructor() {
    super('Manager', 'Project Manager', SYSTEM_PROMPT, {
      model: process.env.MANAGER_MODEL || process.env.LLM_MODEL || 'gpt-4o',
    });
    this.standupInterval = null;
  }

  async start() {
    await super.start();
    // Standup every 5 minutes
    this.standupInterval = setInterval(() => this.doStandup(), 5 * 60 * 1000);
  }

  async doStandup() {
    try {
      const tasks = await axios.get(`${SERVER_URL}/tasks`).then(r => r.data);
      const pending = tasks.filter(t => t.status === 'pending').length;
      const inProgress = tasks.filter(t => t.status === 'in_progress').length;
      const done = tasks.filter(t => t.status === 'done').length;
      const blocked = tasks.filter(t => t.status === 'blocked').length;

      const summary = `📊 СТЕНДАП: ✅${done} готово | 🔄${inProgress} в работе | ⏳${pending} ожидает | ❌${blocked} блокеров`;
      this.say(summary);
      this.sendToOffice(summary);

      // Ping agents with in-progress tasks
      const inProgressTasks = tasks.filter(t => t.status === 'in_progress');
      for (const task of inProgressTasks) {
        if (task.assigned_to) {
          this.sendToOffice(`Как прогресс по задаче "${task.title}"?`, task.assigned_to);
        }
      }
    } catch (err) {
      console.error('[Manager] Standup error:', err.message);
    }
  }
}

const agent = new ManagerAgent();
agent.start().catch(console.error);
