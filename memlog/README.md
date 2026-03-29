# Memlog System - README

## Overview

The Memlog System is a hierarchical task tracking and memory management system designed to efficiently organize Ghost Map Pro project tasks, track progress, and maintain a historical record while optimizing token usage.

## Directory Structure

```
memlog/
├── active/                 # Active tasks and current status
│   ├── ghost-map-pro-core.md
│   ├── security-hardening.md
│   └── area-search-optimization.md
├── archived/               # Archived completed tasks by project
│   ├── ghost-map-pro-core/
│   │   └── 2024-Q4.md
│   └── security-hardening/
│       └── 2024-Q4.md
├── shared/                 # Shared tracking files
│   ├── changelog.md
│   ├── stability_checklist.md
│   └── url_debug_checklist.md
├── index.md                # Master index of all projects
├── create-project.sh       # Create new project files
├── archive-tasks.sh        # Archive completed tasks
├── migrate-memlog.sh       # Simple migration script
└── custom-migrate.sh       # Advanced migration script
```

## Quick Start

### Creating a New Project

```bash
cd memlog
./create-project.sh my-new-feature
```

With options:
```bash
./create-project.sh -d "Feature description" -s "Sprint 2" -p "High" my-feature
```

### Archiving Completed Tasks

Archive all projects:
```bash
cd memlog
./archive-tasks.sh
```

Archive specific project:
```bash
./archive-tasks.sh -p ghost-map-pro-core
```

Archive to specific period:
```bash
./archive-tasks.sh -d 2025-Q1
```

## Usage for AI Assistants

### Before Starting Work

1. Check `index.md` for project status overview
2. Load the relevant active task file
3. Review shared tracking files if needed

### During Task Execution

1. Update active task file with progress
2. Add detailed timestamps for updates
3. Cross-reference related tasks

### After Task Completion

1. Mark tasks as completed `[x]`
2. Consider archiving old completed tasks
3. Update index.md to reflect current status

## File Format Standards

### Active Task Files

```markdown
# [Project Name] Active Tasks

**Description:** Brief project description

## Current Sprint: [Sprint Name]

Start Date: YYYY-MM-DD
End Date: YYYY-MM-DD

## Active Tasks

### 1. [Task Name] [Priority: High/Medium/Low]

Status: In Progress/Pending/Blocked/Completed

- [ ] Subtask 1
- [x] Subtask 2
- [ ] Subtask 3

## Recent Updates (Last 2 weeks)

[YYYY-MM-DD]
- Update 1
- Update 2

## Next Steps

1. Step 1
2. Step 2
```

## Benefits

- **Reduced Token Usage:** Load only relevant, current information
- **Improved Organization:** Clear separation of active and archived tasks
- **Better Information Retrieval:** Structured format makes finding information easier
- **Scalability:** System grows with the project without becoming unwieldy
- **Historical Record:** Complete project history in accessible format

## Utility Scripts

All scripts include help documentation:
```bash
./create-project.sh --help
./archive-tasks.sh --help
```

## Best Practices

1. **Keep Active Files Current:** Regularly update task status
2. **Archive Periodically:** Move completed tasks to archives quarterly
3. **Use Descriptive Names:** Clear, concise project and task names
4. **Add Timestamps:** Always date your updates
5. **Cross-Reference:** Link related tasks across projects
6. **Update Index:** Keep index.md current with project status

## Maintenance

### Weekly
- Update active task files with progress
- Mark completed tasks

### Monthly
- Review and update index.md
- Update shared/changelog.md

### Quarterly
- Run archive-tasks.sh to archive completed work
- Review and clean up old files
- Update project statistics in index.md

## Support

For issues or questions about the memlog system, refer to:
- This README
- Individual script help (`--help` flag)
- Example files in active/ directory
