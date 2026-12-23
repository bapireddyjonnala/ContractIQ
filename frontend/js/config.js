// API Configuration
const API_CONFIG = {
    BASE_URL: window.location.origin,
    ENDPOINTS: {
        UPLOAD: '/api/upload/',
        EXTRACT: '/api/extract/',
        CHAT: '/api/chat/',
        CHAT_HISTORY: '/api/chat/history/',
        EXPORT: '/api/export/',
        HEALTH: '/health'
    },
    ALLOWED_EXTENSIONS: ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.zip'],
    MAX_FILE_SIZE_MB: 25,
    TIMEOUT: 600000,
    POLL_INTERVAL: 2000
};

// Application State
const APP_STATE = {
    currentDocId: null,
    currentSessionId: null,
    currentFileType: null,
    extractionData: null,
    currentFilter: 'all',
    searchQuery: ''
};

// Risk Level Configuration (matches Modern Legal Atelier palette)
const RISK_CONFIG = {
    HIGH: { min: 60, max: 100, color: '#b42318', label: 'HIGH RISK' },
    MEDIUM: { min: 30, max: 59, color: '#d97706', label: 'MEDIUM RISK' },
    LOW: { min: 0, max: 29, color: '#17663a', label: 'LOW RISK' }
};

// Utility Functions
const Utils = {
    generateSessionId: () => {
        return 'session_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
    },

    getFileExtension: (filename) => {
        if (!filename) return '';
        const idx = filename.lastIndexOf('.');
        return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
    },

    getFileTypeLabel: (filename) => {
        const ext = Utils.getFileExtension(filename);
        return ext ? ext.slice(1).toUpperCase() : 'DOC';
    },

    getUnitLabel: (filename, count) => {
        const ext = Utils.getFileExtension(filename);
        const plural = count === 1 ? '' : 's';
        if (ext === '.xlsx' || ext === '.xls') return `sheet${plural}`;
        if (ext === '.zip') return `section${plural}`;
        return `page${plural}`;
    },

    formatFileSize: (bytes) => {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
    },

    getRiskLevel: (score) => {
        if (score >= RISK_CONFIG.HIGH.min) return 'HIGH';
        if (score >= RISK_CONFIG.MEDIUM.min) return 'MEDIUM';
        return 'LOW';
    },

    getRiskColor: (level) => {
        return RISK_CONFIG[level]?.color || '#4b5563';
    },

    truncateText: (text, maxLength) => {
        if (!text || text.length <= maxLength) return text;
        return text.substring(0, maxLength).trimEnd() + '…';
    },

    escapeHtml: (str) => {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    formatElapsed: (seconds) => {
        const mins = String(Math.floor(seconds / 60)).padStart(2, '0');
        const secs = String(seconds % 60).padStart(2, '0');
        return `${mins}:${secs}`;
    }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { API_CONFIG, APP_STATE, RISK_CONFIG, Utils };
}
