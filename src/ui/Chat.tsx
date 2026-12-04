import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../lib/net';

interface Props {
  messages: ChatMessage[];
  players: string[];
  status: 'connecting' | 'connected' | 'error' | 'closed';
  onSend: (text: string) => void;
  onOpenChange: (open: boolean) => void;
}

const SHOW_RECENT_MS = 12000;

export function Chat({ messages, players, status, onSend, onOpenChange }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [, tick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onOpenChange(open);
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open]);

  // Re-render periodically so old messages fade out when the chat is closed
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 2000);
    return () => window.clearInterval(id);
  }, []);

  const now = Date.now();
  const visible = open ? messages.slice(-40) : messages.filter((m) => now - m.time < SHOW_RECENT_MS).slice(-5);

  const submit = () => {
    const t = text.trim();
    if (t) onSend(t.slice(0, 200));
    setText('');
  };

  return (
    <div className={`chat ${open ? 'open' : ''}`}>
      <div className="chat-head">
        <button type="button" className="chat-toggle" onClick={() => setOpen((o) => !o)} aria-label="Чат">
          💬
        </button>
        <span className={`chat-status ${status}`}>
          {status === 'connected' ? `${players.length + 1} онлайн` : status === 'connecting' ? 'подключение…' : 'нет связи'}
        </span>
      </div>
      {(open || visible.length > 0) && (
        <div className="chat-list" ref={listRef}>
          {visible.map((m) => (
            <div key={m.id} className={`chat-msg ${m.system ? 'system' : ''}`}>
              {!m.system && <b>{m.name}: </b>}
              {m.text}
            </div>
          ))}
        </div>
      )}
      {open && (
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={inputRef}
            type="text"
            maxLength={200}
            placeholder="Сообщение…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button type="submit" className="btn primary small">
            ➤
          </button>
          <button type="button" className="btn small" onClick={() => setOpen(false)}>
            ✕
          </button>
        </form>
      )}
    </div>
  );
}
