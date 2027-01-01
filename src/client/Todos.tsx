import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { LIMITS, type Plan, type Todo } from "../shared/types";
import { api } from "./api";
import type { EditPlan } from "./Detail";
import { Editable, Icon } from "./parts";

export function Todos({ cardId, plan, edit }: { cardId: string; plan: Plan; edit: EditPlan }) {
  const [draft, setDraft] = useState("");
  const todos = plan.todos;

  const add = () => {
    const text = draft.trim();
    if (!text) return;
    const todo: Todo = { id: crypto.randomUUID(), text, done: false };
    setDraft("");
    void edit((p) => ({ ...p, todos: [...p.todos, todo] }), () => api.addTodo(cardId, todo));
  };
  const patch = (id: string, change: Partial<Pick<Todo, "text" | "done">>) =>
    void edit((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id ? { ...t, ...change } : t)) }), () => api.patchTodo(cardId, id, change));
  const remove = (id: string) =>
    void edit((p) => ({ ...p, todos: p.todos.filter((t) => t.id !== id) }), () => api.deleteTodo(cardId, id));

  return (
    <div className="todos">
      <ul>
        <AnimatePresence initial={false}>
          {todos.map((t) => (
            <motion.li key={t.id} data-done={t.done || undefined} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28 }}>
              <div>
                <button type="button" className="tick" role="checkbox" aria-checked={t.done} aria-label={t.text} onClick={() => patch(t.id, { done: !t.done })}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                    <motion.path d="M4 12.5l5.5 5.5L20 6.5" initial={false} animate={{ pathLength: t.done ? 1 : 0, opacity: t.done ? 1 : 0 }} transition={{ duration: 0.25 }} />
                  </svg>
                </button>
                <Editable aria-label={`Edit: ${t.text}`} value={t.text} required singleLine maxLength={LIMITS.todo} onSave={(text) => patch(t.id, { text })} />
                <button type="button" className="todo-remove" aria-label={`Remove: ${t.text}`} onClick={() => remove(t.id)}><Icon name="close" size={14} /></button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {todos.length < LIMITS.todos && (
        <input value={draft} maxLength={LIMITS.todo} placeholder={todos.length ? "Add another" : "Add a step"} aria-label="New to-do"
          onChange={(e) => setDraft(e.target.value)} onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); add(); }
            if (e.key === "Escape" && draft) { e.stopPropagation(); setDraft(""); }
          }} />
      )}
    </div>
  );
}
