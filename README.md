# Glance

Static analysis tool for Node.js/Express APIs that automatically discovers routes, extracts request shapes, parses validation schemas, and generates comprehensive API documentation.

## Features

- 🔍 **Static Code Analysis** - Crawls your codebase without running it
- 🛣️ **Route Discovery** - Automatically detects Express routes
- 📋 **Request Shape Extraction** - Identifies req.body, req.query, req.params
- ✅ **Validation Parsing** - Supports Zod schemas
- 🎲 **Example Generation** - Creates realistic example requests
- 📝 **cURL Commands** - Auto-generates cURL commands for testing
- 📊 **Confidence Scoring** - Provides deterministic confidence scores
- 📚 **Documentation** - Generates Markdown and JSON documentation

## Installation

```bash
npm install -g glance
```

Or use with npx:

```bash
npx glance generate
```

## Usage

```bash
# Analyze current directory
npx glance generate

# Specify input and output paths
npx glance generate --input ./src --output ./docs

# Choose output format
npx glance generate --format markdown
npx glance generate --format json
npx glance generate --format both
```

## Requirements

- Node.js >= 18.0.0
- TypeScript codebase (or JavaScript with JSDoc)

## License

MIT
