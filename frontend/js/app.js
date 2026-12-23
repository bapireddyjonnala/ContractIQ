// Main Application
const App = {
    timerHandle: null,
    timerSeconds: 0,

    init: () => {
        App.checkBackendHealth();
        App.setupEventListeners();
        APP_STATE.currentSessionId = Utils.generateSessionId();
    },

    checkBackendHealth: async () => {
        const statusBox = document.getElementById('serverStatus');
        const isHealthy = await API.healthCheck();
        if (statusBox) {
            statusBox.classList.remove('online', 'offline');
            statusBox.classList.add(isHealthy ? 'online' : 'offline');
            const label = statusBox.querySelector('.status-text');
            if (label) {
                label.textContent = isHealthy ? 'Engine online' : 'Engine offline';
            }
        }
        if (!isHealthy) {
            Toast.error('Backend server is not responding. Ensure it is running on port 8000.');
        }
    },

    setupEventListeners: () => {
        const uploadArea = document.getElementById('uploadArea');
        const fileInput = document.getElementById('fileInput');
        const browseBtn = document.getElementById('browseBtn');

        // Prevent double file-chooser trigger (fixes Chrome user-activation warning)
        browseBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            fileInput?.click();
        });

        uploadArea?.addEventListener('click', () => {
            fileInput?.click();
        });

        uploadArea?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInput?.click();
            }
        });

        fileInput?.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                App.handleFileUpload(e.target.files[0]);
            }
        });

        uploadArea?.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadArea.classList.add('drag-over');
        });

        uploadArea?.addEventListener('dragleave', () => {
            uploadArea.classList.remove('drag-over');
        });

        uploadArea?.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadArea.classList.remove('drag-over');
            if (e.dataTransfer.files.length > 0) {
                App.handleFileUpload(e.dataTransfer.files[0]);
            }
        });

        // Brand click
        document.getElementById('brandHome')?.addEventListener('click', (e) => {
            e.preventDefault();
            App.showSection('upload-section');
            App.setActiveNav('upload');
        });

        // Navigation
        document.querySelectorAll('.nav-link').forEach((link) => {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                const page = link.dataset.page;

                if (page === 'docs') {
                    window.open(`${API_CONFIG.BASE_URL}/docs`, '_blank');
                    return;
                }

                if (page === 'about') {
                    App.toggleAboutModal(true);
                    return;
                }

                if (page === 'upload') {
                    App.showSection('upload-section');
                    App.setActiveNav('upload');
                }
            });
        });

        // About modal close handlers
        const aboutModal = document.getElementById('aboutModal');
        document.getElementById('closeAboutBtn')?.addEventListener('click', () => App.toggleAboutModal(false));
        aboutModal?.addEventListener('click', (e) => {
            if (e.target === aboutModal) App.toggleAboutModal(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') App.toggleAboutModal(false);
        });

        document.getElementById('newAnalysisBtn')?.addEventListener('click', () => {
            App.resetApplication();
        });

        document.getElementById('exportBtn')?.addEventListener('click', () => {
            App.handleExport();
        });
    },

    setActiveNav: (page) => {
        document.querySelectorAll('.nav-link').forEach((link) => {
            link.classList.toggle('active', link.dataset.page === page);
        });
    },

    toggleAboutModal: (open) => {
        const modal = document.getElementById('aboutModal');
        if (modal) modal.hidden = !open;
    },

    startTimer: () => {
        App.stopTimer();
        App.timerSeconds = 0;
        const timerEl = document.getElementById('processingTimer');
        if (timerEl) timerEl.textContent = '00:00';
        App.timerHandle = setInterval(() => {
            App.timerSeconds += 1;
            if (timerEl) timerEl.textContent = Utils.formatElapsed(App.timerSeconds);
        }, 1000);
    },

    stopTimer: () => {
        if (App.timerHandle) {
            clearInterval(App.timerHandle);
            App.timerHandle = null;
        }
    },

    handleFileUpload: async (file) => {
        const ext = Utils.getFileExtension(file.name);
        if (!API_CONFIG.ALLOWED_EXTENSIONS.includes(ext)) {
            Toast.error('Unsupported format. Upload PDF, DOCX, DOC, XLSX, XLS, or ZIP.');
            return;
        }

        const maxBytes = API_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024;
        if (file.size > maxBytes) {
            Toast.error(`File size must be under ${API_CONFIG.MAX_FILE_SIZE_MB} MB.`);
            return;
        }

        const fileType = Utils.getFileTypeLabel(file.name);
        APP_STATE.currentFileType = fileType;

        App.showSection('processing-section');
        App.startTimer();
        App.updateProcessingStep(1);
        App.updateProcessingInfo(file.name, null, fileType);
        FactsManager.startRotation();

        try {
            const uploadResult = await API.uploadFile(file);
            APP_STATE.currentDocId = uploadResult.doc_id;
            APP_STATE.currentFileType = uploadResult.file_type || fileType;

            App.updateProcessingInfo(uploadResult.filename, uploadResult.num_pages, APP_STATE.currentFileType);
            Toast.success(uploadResult.message || 'Document uploaded successfully');

            App.updateProcessingStep(2);
            await App.delay(350);

            App.updateProcessingStep(3);
            const extractionResult = await API.extractClauses(uploadResult.doc_id);
            APP_STATE.extractionData = extractionResult;

            App.updateProcessingStep(4);
            await App.delay(350);

            App.updateProcessingStep(5);
            App.stopTimer();
            FactsManager.stopRotation();
            await App.delay(450);

            Toast.success('Contract analysis complete');
            App.showSection('dashboard-section');
            Dashboard.render(extractionResult, APP_STATE.currentFileType);
        } catch (error) {
            console.error('Upload/Extraction error:', error);
            App.stopTimer();
            FactsManager.stopRotation();
            Toast.error(error.message || 'An error occurred during processing');
            setTimeout(() => {
                App.showSection('upload-section');
                App.setActiveNav('upload');
            }, 2200);
        }
    },

    updateProcessingStep: (stepNumber) => {
        const progressFill = document.getElementById('progressFill');
        if (progressFill) {
            progressFill.style.width = `${(stepNumber / 5) * 100}%`;
        }

        for (let i = 1; i <= 5; i++) {
            const stepElement = document.getElementById(`step${i}`);
            if (!stepElement) continue;
            stepElement.classList.remove('active', 'completed');
            if (i < stepNumber) stepElement.classList.add('completed');
            else if (i === stepNumber) stepElement.classList.add('active');
        }

        const statusElement = document.getElementById('processingStatus');
        if (statusElement) {
            if (stepNumber === 5) {
                statusElement.textContent = 'Complete';
                statusElement.className = 'status-badge status-complete';
            } else {
                statusElement.textContent = 'Processing';
                statusElement.className = 'status-badge status-processing';
            }
        }
    },

    updateProcessingInfo: (filename, units, fileType) => {
        const filenameEl = document.getElementById('processingFileName');
        const pagesEl = document.getElementById('processingPages');
        const labelEl = document.getElementById('processingUnitsLabel');
        const badgeEl = document.getElementById('processingFileType');

        if (filenameEl) filenameEl.textContent = filename;
        if (badgeEl && fileType) {
            badgeEl.textContent = fileType;
            badgeEl.className = `format-badge fmt-${fileType.toLowerCase()}`;
        }
        if (labelEl) {
            const ext = Utils.getFileExtension(filename);
            labelEl.textContent = (ext === '.xlsx' || ext === '.xls') ? 'Sheets' : ext === '.zip' ? 'Sections' : 'Pages';
        }
        if (pagesEl) {
            pagesEl.textContent = units ? `${units}` : '—';
        }
    },

    showSection: (sectionId) => {
        document.querySelectorAll('.section').forEach((section) => {
            section.classList.remove('active');
        });
        const target = document.getElementById(sectionId);
        if (target) target.classList.add('active');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    handleExport: async () => {
        if (!APP_STATE.currentDocId) {
            Toast.error('No document to export');
            return;
        }
        try {
            Toast.info('Generating Excel workbook…');
            await API.exportToExcel(APP_STATE.currentDocId);
            Toast.success('Excel workbook downloaded');
        } catch (error) {
            Toast.error('Failed to export: ' + error.message);
        }
    },

    resetApplication: () => {
        App.stopTimer();
        APP_STATE.currentDocId = null;
        APP_STATE.extractionData = null;
        APP_STATE.currentFileType = null;
        APP_STATE.currentSessionId = Utils.generateSessionId();
        APP_STATE.currentFilter = 'all';
        APP_STATE.searchQuery = '';

        const fileInput = document.getElementById('fileInput');
        if (fileInput) fileInput.value = '';
        const searchInput = document.getElementById('clauseSearch');
        if (searchInput) searchInput.value = '';

        if (typeof Chat !== 'undefined' && Chat.resetUI) {
            Chat.resetUI();
        }

        App.showSection('upload-section');
        App.setActiveNav('upload');
        Toast.info('Ready for a new document');
    },

    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
};

document.addEventListener('DOMContentLoaded', () => {
    App.init();
});
