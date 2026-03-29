# 🔒 NSA-GRADE CHROME EXTENSION DEVELOPMENT SYSTEM
## Per Antigravity IDE

---

## 🎯 Cos'è Questo Sistema?

Un sistema completo di **9 workflow specializzati** che simulano un team di sviluppo elite.
Ogni workflow fa assumere all'agente AI un ruolo specifico con competenze dedicate.

---

## 👥 Il Team Virtuale

| # | Ruolo | Agente | Comando | Expertise |
|---|-------|--------|---------|-----------|
| 1 | Requirements Analyst | Dr. Sarah Chen | `/nsa-requirements` | Chrome APIs, User Stories |
| 2 | UX Designer | Marcus Rodriguez | `/nsa-ux-design` | Material Design, A11y |
| 3 | Senior Architect | Dr. James Patterson | `/nsa-architecture` | Security, Modularity |
| 4 | Code Developer | Alexandra Volkov | `/nsa-implement` | Implementation, Quality |
| 5 | Security Analyst | Col. Michael Torres | `/nsa-security-review` | Vulnerabilities, Threats |
| 6 | Compliance Specialist | Lisa Chen | `/nsa-compliance` | Store Policies |
| 7 | Debug Engineer | David Kim | `/nsa-fix-bugs` | Bug Fixes |
| 8 | QA Lead | Jennifer Walsh | `/nsa-test` | Testing |
| 9 | Release Manager | Robert Martinez | `/nsa-package` | Packaging |

---

## ⚡ Quick Start

### 1. Setup (30 secondi)

**Mac/Linux:**
```bash
mkdir my-chrome-extension
cd my-chrome-extension
bash setup.sh
```

**Windows PowerShell:**
```powershell
mkdir my-chrome-extension
cd my-chrome-extension
# Copia i file manualmente o usa Git Bash per eseguire setup.sh
```

### 2. Apri in Antigravity IDE
- File → Open Folder → Seleziona la cartella

### 3. Inizia lo Sviluppo
Nella chat di Antigravity, digita:
```
/nsa-requirements
```

---

## 📋 Workflow Completo

```
┌─────────────────────────────────────────────────────────────────────┐
│                    DEVELOPMENT PIPELINE                              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  PHASE 1: PLANNING                                                   │
│  ┌──────────────────┐     ┌──────────────────┐                      │
│  │/nsa-requirements │────▶│ /nsa-ux-design   │                      │
│  │  Requirements    │     │   UI/UX Design   │                      │
│  └──────────────────┘     └────────┬─────────┘                      │
│                                    │                                 │
│  PHASE 2: ARCHITECTURE             ▼                                 │
│  ┌──────────────────────────────────────────┐                       │
│  │         /nsa-architecture                │                       │
│  │         Code Structure                   │                       │
│  └────────────────────┬─────────────────────┘                       │
│                       │                                              │
│  PHASE 3: BUILD       ▼                                              │
│  ┌──────────────────────────────────────────┐                       │
│  │         /nsa-implement                   │                       │
│  │         Generate Code                    │                       │
│  └────────────────────┬─────────────────────┘                       │
│                       │                                              │
│  PHASE 4: VALIDATE    ▼                                              │
│  ┌──────────────────┐     ┌──────────────────┐                      │
│  │/nsa-security-    │────▶│ /nsa-compliance  │                      │
│  │review            │     │   Store Ready?   │                      │
│  │  Score ≥ 90?     │     └────────┬─────────┘                      │
│  └──────────────────┘              │                                 │
│           │                        │                                 │
│           ▼ (if fail)              │                                 │
│  ┌──────────────────┐              │                                 │
│  │ /nsa-fix-bugs    │◀─────────────┤                                │
│  │   Fix Issues     │              │                                 │
│  └────────┬─────────┘              │                                 │
│           │ (loop)                 │                                 │
│           └────────────────────────┤                                 │
│                                    │                                 │
│  PHASE 5: TEST                     ▼                                 │
│  ┌──────────────────────────────────────────┐                       │
│  │         /nsa-test                        │                       │
│  │         Browser Testing                  │                       │
│  └────────────────────┬─────────────────────┘                       │
│                       │                                              │
│  PHASE 6: RELEASE     ▼                                              │
│  ┌──────────────────────────────────────────┐                       │
│  │         /nsa-package                     │                       │
│  │         Create ZIP                       │                       │
│  └────────────────────┬─────────────────────┘                       │
│                       │                                              │
│                       ▼                                              │
│  ╔══════════════════════════════════════════╗                       │
│  ║     🎉 CHROME WEB STORE READY            ║                       │
│  ╚══════════════════════════════════════════╝                       │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 📁 Struttura File Creata

```
my-chrome-extension/
│
├── .agent/                          # Configurazione Antigravity
│   ├── rules/
│   │   └── nsa-master-rules.md      # Regole sicurezza (sempre attive)
│   └── workflows/
│       ├── nsa-requirements.md      # → /nsa-requirements
│       ├── nsa-ux-design.md         # → /nsa-ux-design
│       ├── nsa-architecture.md      # → /nsa-architecture
│       ├── nsa-implement.md         # → /nsa-implement
│       ├── nsa-security-review.md   # → /nsa-security-review
│       ├── nsa-compliance.md        # → /nsa-compliance
│       ├── nsa-fix-bugs.md          # → /nsa-fix-bugs
│       ├── nsa-test.md              # → /nsa-test
│       ├── nsa-package.md           # → /nsa-package
│       └── nsa-full-cycle.md        # → /nsa-full-cycle
│
├── src/                             # Codice sorgente (generato)
│   ├── background/
│   ├── popup/
│   ├── content/
│   ├── options/
│   └── utils/
│
├── assets/                          # Risorse statiche
│   └── icons/
│
├── docs/                            # Documentazione (generata)
│   ├── requirements.md
│   ├── ux-specification.md
│   ├── architecture.md
│   ├── security-audit.md
│   ├── compliance-report.md
│   ├── test-report.md
│   └── release-report.md
│
├── setup.sh                         # Script di setup
└── README.md                        # Questa guida
```

---

## 🔐 Regole di Sicurezza Integrate

Ogni workflow rispetta queste regole **non negoziabili**:

### ❌ MAI USARE
```javascript
eval()                    // Iniezione codice
new Function()            // Esecuzione dinamica
innerHTML = input         // XSS
document.write()          // Rischio sicurezza
onclick="..."             // Handler inline
<script>...</script>      // Script inline
var                       // Solo const/let
==                        // Solo ===
```

### ✅ SEMPRE USARE
```javascript
'use strict';
try { } catch (error) { }
if (chrome.runtime.lastError) { }
element.textContent = text;
element.addEventListener('click', handler);
```

---

## 📊 Quality Gates

| Gate | Criterio | Workflow |
|------|----------|----------|
| Requirements | Documento completo | /nsa-requirements |
| UX | Specifiche UI definite | /nsa-ux-design |
| Architecture | Struttura approvata | /nsa-architecture |
| Code | File creati, nessun placeholder | /nsa-implement |
| Security | Score ≥ 90 | /nsa-security-review |
| Compliance | Store ready | /nsa-compliance |
| Testing | All tests pass | /nsa-test |
| Release | Package verificato | /nsa-package |

---

## 🔄 Esempio di Sessione

```
User: /nsa-requirements

Agent (Dr. Sarah Chen): 
I'll help you define the requirements for your Chrome extension.

1. What should the extension be called?
2. What problem does it solve?
3. Who are the target users?
4. What are the 3-5 main features?

User: 
Name: FocusMode
Purpose: Help users stay focused by blocking distracting sites
Users: Remote workers and students
Features:
1. Block list of distracting sites
2. Focus timer (pomodoro style)
3. Stats dashboard
4. Quick toggle on/off

Agent: 
📄 Analyzing requirements...

[Creates detailed requirements document]

✅ Requirements Analysis Complete
📄 Document saved: docs/requirements.md

➡️ Next: Run /nsa-ux-design to design the interface
```

---

## ❓ FAQ

**Q: L'agente dimentica le istruzioni precedenti?**
A: No, le Rules sono sempre attive. I workflow sono prompt salvati che puoi richiamare.

**Q: Posso usare Claude invece di Gemini?**
A: Sì! Antigravity supporta Claude Sonnet 4.5. Cambia modello nelle impostazioni.

**Q: I workflow funzionano offline?**
A: No, Antigravity richiede connessione internet per l'AI.

**Q: Posso personalizzare i workflow?**
A: Sì! Modifica i file in `.agent/workflows/` come preferisci.

---

## 📚 Risorse

- [Antigravity Download](https://antigravity.google/download)
- [Chrome Extension Docs](https://developer.chrome.com/docs/extensions/)
- [Manifest V3 Guide](https://developer.chrome.com/docs/extensions/mv3/)
- [Chrome Web Store](https://chrome.google.com/webstore/devconsole)

---

## 📝 Changelog

- **v1.0.0** - Release iniziale con 9 workflow
