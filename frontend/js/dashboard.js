// Dashboard Module
const Dashboard = {
    filtersBound: false,

    render: (data, fileTypeOverride = null) => {
        const fileType = fileTypeOverride || Utils.getFileTypeLabel(data.filename);

        const filenameEl = document.getElementById('dashboardFileName');
        if (filenameEl) filenameEl.textContent = data.filename;

        const badgeEl = document.getElementById('dashboardFileType');
        if (badgeEl) {
            badgeEl.textContent = fileType;
            badgeEl.className = `format-badge fmt-${fileType.toLowerCase()}`;
        }

        const metaEl = document.getElementById('dashboardMeta');
        if (metaEl) {
            const unitLabel = Utils.getUnitLabel(data.filename, data.num_pages);
            const foundCount = data.clauses.filter((c) => c.found).length;
            metaEl.textContent = `${data.num_pages} ${unitLabel} · ${foundCount}/${data.clauses.length} clauses detected`;
        }

        APP_STATE.currentFilter = 'all';
        APP_STATE.searchQuery = '';
        const searchInput = document.getElementById('clauseSearch');
        if (searchInput) searchInput.value = '';
        document.querySelectorAll('.filter-btn').forEach((b) => {
            b.classList.toggle('active', b.dataset.filter === 'all');
        });

        Dashboard.renderRiskOverview(data);
        Dashboard.renderClausesList(data.clauses);
        Dashboard.updateFilterCounts(data.clauses);
        Dashboard.setupFilters();
    },

    renderRiskOverview: (data) => {
        const scoreEl = document.getElementById('overallScore');
        const levelEl = document.getElementById('overallRiskLevel');
        const gaugeFill = document.getElementById('gaugeFill');
        const summaryEl = document.getElementById('riskSummaryText');

        const score = Math.round(data.overall_risk_score);
        if (scoreEl) scoreEl.textContent = score;

        if (levelEl) {
            levelEl.textContent = data.risk_level;
            levelEl.style.color = Utils.getRiskColor(data.risk_level);
        }

        if (summaryEl) {
            if (data.risk_level === 'HIGH') {
                summaryEl.textContent = 'Elevated legal exposure detected — prioritize high-risk and missing critical items.';
            } else if (data.risk_level === 'MEDIUM') {
                summaryEl.textContent = 'Moderate exposure — review flagged clauses before signing or renewing.';
            } else {
                summaryEl.textContent = 'Favorable risk profile across the detected clauses in this document.';
            }
        }

        if (gaugeFill) {
            const percentage = Math.max(0, Math.min(1, data.overall_risk_score / 100));
            const offset = 251.2 - 251.2 * percentage;
            setTimeout(() => {
                gaugeFill.style.strokeDashoffset = offset;
                gaugeFill.style.stroke = Utils.getRiskColor(data.risk_level);
            }, 180);
        }

        // KPI counts
        document.getElementById('highRiskCount').textContent = data.high_risk_count;
        document.getElementById('mediumRiskCount').textContent = data.medium_risk_count;
        document.getElementById('lowRiskCount').textContent = data.low_risk_count;
        document.getElementById('missingCriticalCount').textContent = data.missing_critical_count;

        // Distribution bar
        const totalScored = Math.max(data.high_risk_count + data.medium_risk_count + data.low_risk_count, 1);
        document.getElementById('distHigh').style.width = `${(data.high_risk_count / totalScored) * 100}%`;
        document.getElementById('distMedium').style.width = `${(data.medium_risk_count / totalScored) * 100}%`;
        document.getElementById('distLow').style.width = `${(data.low_risk_count / totalScored) * 100}%`;

        const foundCount = data.clauses.filter((c) => c.found).length;
        const foundPill = document.getElementById('foundCountPill');
        if (foundPill) foundPill.textContent = `${foundCount} / ${data.clauses.length} detected`;
    },

    updateFilterCounts: (clauses) => {
        const counts = {
            all: clauses.length,
            high: clauses.filter((c) => c.risk_level === 'HIGH').length,
            medium: clauses.filter((c) => c.risk_level === 'MEDIUM').length,
            low: clauses.filter((c) => c.risk_level === 'LOW').length,
            missing: clauses.filter((c) => c.risk_level === 'NOT_FOUND').length
        };
        document.getElementById('countAll').textContent = counts.all;
        document.getElementById('countHigh').textContent = counts.high;
        document.getElementById('countMedium').textContent = counts.medium;
        document.getElementById('countLow').textContent = counts.low;
        document.getElementById('countMissing').textContent = counts.missing;
    },

    renderClausesList: (clauses) => {
        const clausesList = document.getElementById('clausesList');
        if (!clausesList) return;
        clausesList.innerHTML = '';

        const order = { HIGH: 0, MEDIUM: 1, LOW: 2, NOT_FOUND: 3 };
        const sortedClauses = [...clauses].sort((a, b) => {
            const oDiff = (order[a.risk_level] ?? 9) - (order[b.risk_level] ?? 9);
            if (oDiff !== 0) return oDiff;
            return (b.risk_score || 0) - (a.risk_score || 0);
        });

        const filename = APP_STATE.extractionData?.filename || '';
        sortedClauses.forEach((clause) => {
            clausesList.appendChild(Dashboard.createClauseElement(clause, filename));
        });
    },

    createClauseElement: (clause, filename) => {
        const div = document.createElement('div');
        div.className = 'clause-item';
        div.dataset.riskLevel = clause.risk_level.toLowerCase();
        div.dataset.searchText = `${clause.clause_type} ${clause.extracted_text || ''}`.toLowerCase();

        let riskBadgeClass = 'risk-not-found';
        if (clause.risk_level === 'HIGH') riskBadgeClass = 'risk-high';
        else if (clause.risk_level === 'MEDIUM') riskBadgeClass = 'risk-medium';
        else if (clause.risk_level === 'LOW') riskBadgeClass = 'risk-low';

        const confPct = Math.round((clause.confidence || 0) * 100);
        const confidenceHTML = clause.found
            ? `<span class="confidence-meter" title="Model confidence">
                   <span class="conf-track"><span class="conf-fill" style="width:${confPct}%"></span></span>
                   ${confPct}%
               </span>`
            : '';

        const fullText = clause.found && clause.extracted_text ? clause.extracted_text : '';
        const needsTruncate = fullText.length > 210;
        const shortText = needsTruncate ? Utils.truncateText(fullText, 210) : fullText;

        const textHTML = clause.found && fullText
            ? `<p class="clause-text" data-expanded="false">${Utils.escapeHtml(shortText)}</p>`
            : `<p class="clause-text not-found">Not detected in this document</p>`;

        const ext = Utils.getFileExtension(filename);
        const locLabel = (ext === '.xlsx' || ext === '.xls') ? 'Sheet' : ext === '.zip' ? 'Section' : 'Page';

        const metaHTML = clause.found
            ? `<div class="clause-footer-row">
                   <div class="clause-meta">
                       ${clause.page_number ? `<span><i class="fas fa-location-dot"></i> ${locLabel} ${clause.page_number}</span>` : ''}
                       ${clause.char_start !== null ? `<span><i class="fas fa-code"></i> ${clause.char_start}–${clause.char_end}</span>` : ''}
                   </div>
                   ${needsTruncate ? '<button type="button" class="expand-toggle">Show full clause</button>' : ''}
               </div>`
            : '';

        const warningHTML = clause.reliability_flag
            ? `<div class="reliability-warning">
                   <i class="fas fa-triangle-exclamation"></i>
                   <span>${clause.reliability_flag === 'REQUIRES_HUMAN_VERIFICATION'
                       ? 'Low confidence — verify against original document'
                       : 'Critical clause missing — legal review recommended'}</span>
               </div>`
            : '';

        const riskLabel = clause.risk_level === 'NOT_FOUND'
            ? 'NOT FOUND'
            : `${clause.risk_level} · ${clause.risk_score}`;

        div.innerHTML = `
            <div class="clause-header">
                <h4 class="clause-title">${Utils.escapeHtml(clause.clause_type)}</h4>
                <div class="clause-badges">
                    <span class="risk-badge ${riskBadgeClass}">${riskLabel}</span>
                    ${confidenceHTML}
                </div>
            </div>
            ${textHTML}
            ${metaHTML}
            ${warningHTML}
        `;

        if (needsTruncate) {
            const toggleBtn = div.querySelector('.expand-toggle');
            const textP = div.querySelector('.clause-text');
            const toggle = () => {
                const expanded = textP.dataset.expanded === 'true';
                textP.textContent = expanded ? shortText : fullText;
                textP.dataset.expanded = expanded ? 'false' : 'true';
                toggleBtn.textContent = expanded ? 'Show full clause' : 'Collapse';
            };
            toggleBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggle();
            });
            div.addEventListener('click', toggle);
        }

        return div;
    },

    setupFilters: () => {
        if (Dashboard.filtersBound) return;
        Dashboard.filtersBound = true;

        document.querySelectorAll('.filter-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
                btn.classList.add('active');
                APP_STATE.currentFilter = btn.dataset.filter;
                Dashboard.applyFilters();
            });
        });

        const searchInput = document.getElementById('clauseSearch');
        searchInput?.addEventListener('input', (e) => {
            APP_STATE.searchQuery = e.target.value.trim().toLowerCase();
            Dashboard.applyFilters();
        });
    },

    applyFilters: () => {
        const filter = APP_STATE.currentFilter || 'all';
        const query = APP_STATE.searchQuery || '';
        const items = document.querySelectorAll('.clause-item');
        let visibleCount = 0;

        items.forEach((item) => {
            const level = item.dataset.riskLevel;
            const hay = item.dataset.searchText || '';

            let matchesFilter = true;
            if (filter === 'high') matchesFilter = level === 'high';
            else if (filter === 'medium') matchesFilter = level === 'medium';
            else if (filter === 'low') matchesFilter = level === 'low';
            else if (filter === 'missing') matchesFilter = level === 'not_found';

            const matchesQuery = !query || hay.includes(query);
            const show = matchesFilter && matchesQuery;
            item.classList.toggle('hidden', !show);
            if (show) visibleCount += 1;
        });

        const emptyState = document.getElementById('emptyFilterState');
        if (emptyState) emptyState.hidden = visibleCount > 0;
    }
};
