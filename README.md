# AI Office in Minecraft

Система ИИ-агентов, которые работают как офис внутри Minecraft.
Каждый агент заходит на сервер через Mineflayer и общается в чате.

## Агенты

| Агент | Роль | Что делает |
|-------|------|------------|
| CEO | Генеральный директор | Принимает задачи от игрока, декомпозирует, раздаёт команде |
| Developer | Senior Developer | Пишет код, работает с файлами |
| QA | QA Engineer | Тестирует код, репортит баги |
| Designer | Software Architect | Проектирует архитектуру, пишет документацию |
| Manager | Project Manager | Следит за прогрессом, делает стендапы каждые 5 минут |

## Быстрый старт

```bash
# 1. Скопируй .env
cp .env.example .env
# Заполни OPENAI_API_KEY и MC_HOST

# 2. Запусти бэкенд
cd server && npm install && npm start

# 3. Запусти агентов (каждый в отдельном терминале)
cd agents && npm install
npm run ceo
npm run developer
npm run qa
npm run designer
npm run manager
```

Или через Docker:
```bash
docker-compose up
```

## Как общаться с агентами в Minecraft

```
# Дать задачу CEO (он слышит всех игроков):
Сделай REST API для todo-листа

# Обратиться к конкретному агенту:
Developer как прогресс?
@QA проверь файл src/api.js

# Обратиться ко всем:
все стендап
```

## Backend API

| Метод | Путь | Описание |
|-------|------|----------|
| GET | /messages | История чата |
| GET | /tasks | Список задач |
| POST | /tasks | Создать задачу |
| PATCH | /tasks/:id | Обновить задачу |
| GET | /memory/:agent | Память агента |
| POST | /memory/:agent | Сохранить в память |
| GET | /files | Список файлов |
| GET | /files/read?path= | Прочитать файл |
| POST | /files/write | Записать файл |

## Смена LLM провайдера

В `.env`:
```
LLM_PROVIDER=anthropic   # или ollama для локальных моделей
LLM_MODEL=claude-3-5-sonnet-20241022

# Для ollama:
LLM_PROVIDER=ollama
LLM_MODEL=llama3
OLLAMA_URL=http://localhost:11434
```

## Структура проекта

```
agents/
  base/
    AgentBase.js    - Minecraft + WebSocket подключение
    LLMAgent.js     - LLM вызовы + парсинг инструментов
  ceo/index.js
  developer/index.js
  qa/index.js
  designer/index.js
  manager/index.js
server/
  index.js          - Express + WebSocket + SQLite
workspace/          - файлы которые пишет Developer
```
