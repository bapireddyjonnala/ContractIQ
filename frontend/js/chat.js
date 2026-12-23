// Chat Module
const Chat = {
    isProcessing: false,

    welcomeMarkup: `
        <div class="chat-welcome">
            <div class="welcome-seal">
                <i class="fas fa-comment-dots"></i>
            </div>
            <h4>Ask about this document</h4>
            <p>Query specific obligations, liability limits, renewal traps, or governing law directly.</p>
            <div class="suggested-questions">
                <button type="button" class="suggested-btn">What is the termination notice period? <i class="fas fa-arrow-right"></i></button>
                <button type="button" class="suggested-btn">Summarize the high-risk clauses. <i class="fas fa-arrow-right"></i></button>
                <button type="button" class="suggested-btn">Is there a liability cap or indemnity? <i class="fas fa-arrow-right"></i></button>
            </div>
        </div>
    `,

    init: () => {
        const chatInput = document.getElementById('chatInput');
        const sendBtn = document.getElementById('sendBtn');
        const clearBtn = document.getElementById('clearChatBtn');

        sendBtn?.addEventListener('click', () => Chat.sendMessage());

        chatInput?.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                Chat.sendMessage();
            }
        });

        clearBtn?.addEventListener('click', () => Chat.clearChat());
        Chat.bindSuggestedButtons();
    },

    bindSuggestedButtons: () => {
        document.querySelectorAll('.suggested-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const chatInput = document.getElementById('chatInput');
                if (chatInput) {
                    chatInput.value = btn.textContent.trim();
                    Chat.sendMessage();
                }
            });
        });
    },

    resetUI: () => {
        const chatMessages = document.getElementById('chatMessages');
        if (chatMessages) {
            chatMessages.innerHTML = Chat.welcomeMarkup;
            Chat.bindSuggestedButtons();
        }
    },

    sendMessage: async () => {
        const chatInput = document.getElementById('chatInput');
        const sendBtn = document.getElementById('sendBtn');
        if (!chatInput || !sendBtn) return;

        const query = chatInput.value.trim();
        if (!query) {
            Toast.error('Please enter a question');
            return;
        }
        if (!APP_STATE.currentDocId) {
            Toast.error('No document loaded');
            return;
        }
        if (Chat.isProcessing) return;

        Chat.isProcessing = true;
        sendBtn.disabled = true;

        Chat.addMessage(query, 'user');
        chatInput.value = '';

        const typingId = Chat.addTypingIndicator();

        try {
            const response = await API.sendChatMessage(
                APP_STATE.currentSessionId,
                APP_STATE.currentDocId,
                query
            );
            Chat.removeTypingIndicator(typingId);
            Chat.addMessage(response.answer, 'ai', response.sources);
        } catch (error) {
            Chat.removeTypingIndicator(typingId);
            Toast.error('Chat error: ' + error.message);
            Chat.addMessage('Sorry, I encountered an error answering that question. Check your GEMINI_API_KEY in backend/.env if this persists.', 'ai');
        } finally {
            Chat.isProcessing = false;
            sendBtn.disabled = false;
            chatInput.focus();
        }
    },

    addMessage: (text, sender, sources = []) => {
        const chatMessages = document.getElementById('chatMessages');
        if (!chatMessages) return;

        const welcome = chatMessages.querySelector('.chat-welcome');
        if (welcome) welcome.remove();

        const messageDiv = document.createElement('div');
        messageDiv.className = `chat-message message-${sender}`;
        const avatarIcon = sender === 'ai' ? 'scale-balanced' : 'user';

        let sourcesHTML = '';
        if (sender === 'ai' && sources && sources.length > 0) {
            const seen = new Set();
            const chips = [];
            sources.forEach((s) => {
                const label = s.clause_type ? `${s.clause_type}` : 'Contract text';
                if (!seen.has(label) && chips.length < 4) {
                    seen.add(label);
                    chips.push(`<span class="source-chip"><i class="fas fa-quote-left"></i> ${Utils.escapeHtml(label)}</span>`);
                }
            });
            if (chips.length) {
                sourcesHTML = `<div class="message-sources">${chips.join('')}</div>`;
            }
        }

        messageDiv.innerHTML = `
            <div class="message-avatar">
                <i class="fas fa-${avatarIcon}"></i>
            </div>
            <div class="message-content">
                <div class="message-bubble">${Chat.formatMessageText(text)}</div>
                ${sourcesHTML}
            </div>
        `;

        chatMessages.appendChild(messageDiv);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    },

    _stripMarkdown: (text) => {
        return text
            .replace(/\*\*(.+?)\*\*/g, '$1')
            .replace(/__(.+?)__/g, '$1')
            .replace(/\*(.+?)\*/g, '$1')
            .replace(/_(.+?)_/g, '$1')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/^[\*\-•]\s+/gm, '• ')
            .replace(/\[(.+?)\]\(.+?\)/g, '$1')
            .replace(/`(.+?)`/g, '$1')
            .replace(/\n{3,}/g, '\n\n');
    },

    formatMessageText: (text) => {
        const safe = Utils.escapeHtml(Chat._stripMarkdown(text || ''));
        return safe.replace(/\n/g, '<br>');
    },

    addTypingIndicator: () => {
        const chatMessages = document.getElementById('chatMessages');
        if (!chatMessages) return null;

        const typingDiv = document.createElement('div');
        typingDiv.className = 'chat-message message-ai';
        typingDiv.id = 'typing-indicator';
        typingDiv.innerHTML = `
            <div class="message-avatar">
                <i class="fas fa-scale-balanced"></i>
            </div>
            <div class="message-content">
                <div class="message-bubble">
                    <i class="fas fa-circle-notch fa-spin"></i> Reviewing contract…
                </div>
            </div>
        `;
        chatMessages.appendChild(typingDiv);
        chatMessages.scrollTop = chatMessages.scrollHeight;
        return 'typing-indicator';
    },

    removeTypingIndicator: (id) => {
        const indicator = document.getElementById(id);
        if (indicator) indicator.remove();
    },

    clearChat: async () => {
        if (!APP_STATE.currentSessionId) return;
        try {
            await API.clearChatSession(APP_STATE.currentSessionId);
        } catch (error) {
            // Reset UI cleanly even if backend session didn't exist yet
        }
        Chat.resetUI();
        Toast.success('Conversation cleared');
    }
};

document.addEventListener('DOMContentLoaded', () => {
    Chat.init();
});
