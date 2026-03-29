#!/bin/bash

# create-project.sh - Create a new project task file with standardized format

set -e

# Default values
DESCRIPTION=""
SPRINT="Sprint 1"
PRIORITY="Medium"
PROJECT_NAME=""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Function to display help
show_help() {
    cat << EOF
Usage: ./create-project.sh [OPTIONS] PROJECT_NAME

Create a new project task file with standardized format.

OPTIONS:
    -d, --description DESC    Add a project description
    -s, --sprint SPRINT      Set the initial sprint name/number (default: Sprint 1)
    -p, --priority PRIORITY  Set the default task priority (default: Medium)
    -h, --help              Show this help message

EXAMPLES:
    ./create-project.sh new-project
    ./create-project.sh -d "API Service" api-service
    ./create-project.sh -s "Q1-Sprint" -p "High" new-project

EOF
}

# Parse command line arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        -d|--description)
            DESCRIPTION="$2"
            shift 2
            ;;
        -s|--sprint)
            SPRINT="$2"
            shift 2
            ;;
        -p|--priority)
            PRIORITY="$2"
            shift 2
            ;;
        -h|--help)
            show_help
            exit 0
            ;;
        -*)
            echo -e "${RED}Error: Unknown option $1${NC}"
            show_help
            exit 1
            ;;
        *)
            PROJECT_NAME="$1"
            shift
            ;;
    esac
done

# Validate project name
if [ -z "$PROJECT_NAME" ]; then
    echo -e "${RED}Error: PROJECT_NAME is required${NC}"
    show_help
    exit 1
fi

# Get current date
CURRENT_DATE=$(date +%Y-%m-%d)

# Create filename
FILENAME="active/${PROJECT_NAME}.md"

# Check if file already exists
if [ -f "$FILENAME" ]; then
    echo -e "${YELLOW}Warning: Project file already exists: $FILENAME${NC}"
    read -p "Overwrite? (y/n) " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        echo "Cancelled."
        exit 0
    fi
fi

# Create project file
cat > "$FILENAME" << EOF
# ${PROJECT_NAME} Active Tasks

$([ -n "$DESCRIPTION" ] && echo "**Description:** $DESCRIPTION" || echo "")

## Current Sprint: ${SPRINT}

Start Date: ${CURRENT_DATE}
End Date: TBD

## Active Tasks

### 1. Initial Setup [Priority: ${PRIORITY}]

Status: Pending

- [ ] Define project requirements
- [ ] Set up development environment
- [ ] Create initial documentation

## Recent Updates (Last 2 weeks)

[${CURRENT_DATE}]
- Project created

## Next Steps

1. Define project scope and objectives
2. Set up initial development environment
3. Create project roadmap

EOF

echo -e "${GREEN}✓ Created project file: $FILENAME${NC}"

# Update index.md
INDEX_FILE="index.md"

# Create index.md if it doesn't exist
if [ ! -f "$INDEX_FILE" ]; then
    cat > "$INDEX_FILE" << EOF
# Memlog Index

Last Updated: ${CURRENT_DATE}

## Active Projects

EOF
fi

# Check if project already in index
if ! grep -q "### ${PROJECT_NAME}" "$INDEX_FILE"; then
    # Add project to index
    sed -i '' "/## Active Projects/a\\
\\
### ${PROJECT_NAME}\\
\\
Status: Active  \\
Current Sprint: ${SPRINT}  \\
Last Updated: ${CURRENT_DATE}  \\
$([ -n "$DESCRIPTION" ] && echo "Description: $DESCRIPTION  " || echo "")\\
File: [${PROJECT_NAME}.md](active/${PROJECT_NAME}.md)
" "$INDEX_FILE"
    
    echo -e "${GREEN}✓ Updated index: $INDEX_FILE${NC}"
else
    echo -e "${YELLOW}Note: Project already exists in index${NC}"
fi

echo -e "${GREEN}✓ Project setup complete!${NC}"
