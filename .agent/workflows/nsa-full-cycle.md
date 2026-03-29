---
description: "[MASTER] Full NSA-Grade Development Cycle - Run all workflows in sequence"
---

# 🚀 NSA-GRADE FULL DEVELOPMENT CYCLE

## OVERVIEW

This workflow orchestrates the complete Chrome extension development process.
Execute this when you want to build an extension from scratch.

---

## DEVELOPMENT PHASES

```
╔══════════════════════════════════════════════════════════════════════╗
║              NSA-GRADE CHROME EXTENSION DEVELOPMENT                  ║
╠══════════════════════════════════════════════════════════════════════╣
║                                                                      ║
║   PHASE 1: PLANNING                                                  ║
║   ┌──────────────────┐    ┌──────────────────┐                      ║
║   │ /nsa-requirements│───▶│ /nsa-ux-design   │                      ║
║   │ Dr. Sarah Chen   │    │ Marcus Rodriguez │                      ║
║   └──────────────────┘    └────────┬─────────┘                      ║
║                                    │                                 ║
║   PHASE 2: ARCHITECTURE            ▼                                 ║
║   ┌──────────────────────────────────────────┐                      ║
║   │ /nsa-architecture                        │                      ║
║   │ Dr. James Patterson                      │                      ║
║   └──────────────────┬───────────────────────┘                      ║
║                      │                                               ║
║   PHASE 3: BUILD     ▼                                               ║
║   ┌──────────────────────────────────────────┐                      ║
║   │ /nsa-implement                           │                      ║
║   │ Alexandra Volkov                         │                      ║
║   └──────────────────┬───────────────────────┘                      ║
║                      │                                               ║
║   PHASE 4: VALIDATE  ▼                                               ║
║   ┌──────────────────┐    ┌──────────────────┐                      ║
║   │/nsa-security-    │───▶│ /nsa-compliance  │                      ║
║   │review            │    │ Lisa Chen        │                      ║
║   │Col. Michael Torres│   └────────┬─────────┘                      ║
║   └──────────────────┘             │                                 ║
║                                    │                                 ║
║   PHASE 5: FIX (if needed)         ▼                                 ║
║   ┌──────────────────────────────────────────┐                      ║
║   │ /nsa-fix-bugs (loop until pass)          │                      ║
║   │ David Kim                                │                      ║
║   └──────────────────┬───────────────────────┘                      ║
║                      │                                               ║
║   PHASE 6: TEST      ▼                                               ║
║   ┌──────────────────────────────────────────┐                      ║
║   │ /nsa-test                                │                      ║
║   │ Jennifer Walsh                           │                      ║
║   └──────────────────┬───────────────────────┘                      ║
║                      │                                               ║
║   PHASE 7: RELEASE   ▼                                               ║
║   ┌──────────────────────────────────────────┐                      ║
║   │ /nsa-package                             │                      ║
║   │ Robert Martinez                          │                      ║
║   └──────────────────────────────────────────┘                      ║
║                      │                                               ║
║                      ▼                                               ║
║   ╔══════════════════════════════════════════╗                      ║
║   ║  🎉 CHROME WEB STORE READY               ║                      ║
║   ╚══════════════════════════════════════════╝                      ║
║                                                                      ║
╚══════════════════════════════════════════════════════════════════════╝
```

---

## WORKFLOW SEQUENCE

Execute these commands in order:

### Step 1: Requirements Analysis
```
/nsa-requirements
```
- Define extension purpose
- Identify features
- Specify Chrome APIs needed
- Document user stories

**Gate**: Requirements document complete

---

### Step 2: UX Design
```
/nsa-ux-design
```
- Design popup interface
- Create component specs
- Define user flows
- Generate CSS design system

**Gate**: UX specification and CSS complete

---

### Step 3: Architecture
```
/nsa-architecture
```
- Define module structure
- Create file hierarchy
- Specify API contracts
- Document data flow

**Gate**: Architecture document complete

---

### Step 4: Implementation
```
/nsa-implement
```
- Generate all code files
- Create manifest.json
- Build popup, background, utilities
- Set up storage and messaging

**Gate**: All files created and valid

---

### Step 5: Security Audit
```
/nsa-security-review
```
- Scan for vulnerabilities
- Check for forbidden patterns
- Verify error handling
- Calculate security score

**Gate**: Security score ≥ 90

---

### Step 6: Compliance Check
```
/nsa-compliance
```
- Validate Manifest V3
- Check permissions
- Verify store requirements
- Create privacy policy if needed

**Gate**: Compliance report approved

---

### Step 7: Bug Fixes (if needed)
```
/nsa-fix-bugs
```
- Fix identified issues
- Apply minimal changes
- Verify fixes

**Gate**: All P0/P1 issues resolved

---

### Step 8: Browser Testing
```
/nsa-test
```
- Load in Chrome
- Test all features
- Check console for errors
- Verify accessibility

**Gate**: All tests pass

---

### Step 9: Release Package
```
/nsa-package
```
- Create production build
- Generate ZIP package
- Prepare store listing
- Final verification

**Gate**: Package ready for submission

---

## DECISION POINTS

```
After /nsa-security-review:
├── Score ≥ 90 → Continue to /nsa-compliance
└── Score < 90 → Go to /nsa-fix-bugs, then re-run /nsa-security-review

After /nsa-compliance:
├── STORE READY → Continue to /nsa-test
└── NEEDS WORK → Go to /nsa-fix-bugs, then re-run /nsa-compliance

After /nsa-test:
├── ALL PASS → Continue to /nsa-package
└── FAILURES → Go to /nsa-fix-bugs, then re-run /nsa-test
```

---

## QUICK START

For a new Chrome extension project:

1. Create project folder
2. Open in Antigravity IDE
3. Run: `/nsa-requirements`
4. Follow the workflow sequence above

---

## TEAM ROSTER

| Role | Agent | Expertise |
|------|-------|-----------|
| Requirements Analyst | Dr. Sarah Chen | Chrome APIs, User Stories |
| UX Designer | Marcus Rodriguez | Material Design, A11y |
| Architect | Dr. James Patterson | Security, Modularity |
| Developer | Alexandra Volkov | Implementation, Quality |
| Security Analyst | Col. Michael Torres | Vulnerabilities, Threats |
| Compliance Specialist | Lisa Chen | Store Policies |
| Debug Engineer | David Kim | Bug Fixes |
| QA Lead | Jennifer Walsh | Testing |
| Release Manager | Robert Martinez | Packaging |

---

## SUPPORT

If you get stuck at any phase:
1. Review the relevant workflow documentation
2. Check the generated reports in `docs/`
3. Re-run the failing workflow with more specific instructions
