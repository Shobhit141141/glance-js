#!/usr/bin/env node

import { Command } from "commander";
import * as path from "path";
import * as fs from "fs";
import { CodebaseCrawler } from "../crawler/codebase-crawler";
import { RouteDiscovery } from "../discovery/route-discovery";
import { RouteRegistry } from "../discovery/route-registry";
import { RequestShapeAnalyzer } from "../analysis/request-shape";
import { ValidationParser } from "../analysis/validation-parser";
import { ExampleGenerator } from "../generation/example-generator";
import { CurlGenerator } from "../generation/curl-generator";
import { ConfidenceScorer } from "../scoring/confidence-scorer";
import { DocGenerator, OutputFormat } from "../generation/doc-generator";

const program = new Command();

program.name("glance").description("Static analysis tool for Node.js/Express APIs").version("0.1.0");

program
  .command("generate")
  .description("Generate API documentation from codebase")
  .option("-i, --input <path>", "Input directory to analyze", process.cwd())
  .option("-o, --output <path>", "Output directory for documentation", "./docs")
  .option("-f, --format <format>", "Output format: markdown, json, or both", "both")
  .option("--base-url <url>", "Base URL for cURL commands", "http://localhost:3000")
  .action(async (options) => {
    try {
      await generateDocs(options);
    } catch (error) {
      console.error("Error generating documentation:", error);
      process.exit(1);
    }
  });

program.parse();

async function generateDocs(options: { input: string; output: string; format: string; baseUrl: string }) {
  console.log("🔍 Glance - API Documentation Generator");
  console.log("");

  const inputPath = path.resolve(options.input);
  const outputPath = path.resolve(options.output);

  // Validate input path
  if (!fs.existsSync(inputPath)) {
    console.error(`Error: Input directory does not exist: ${inputPath}`);
    process.exit(1);
  }

  // Create output directory if it doesn't exist
  if (!fs.existsSync(outputPath)) {
    fs.mkdirSync(outputPath, { recursive: true });
  }

  // Validate format
  const format = options.format as OutputFormat;
  if (!["markdown", "json", "both"].includes(format)) {
    console.error(`Error: Invalid format. Must be one of: markdown, json, both`);
    process.exit(1);
  }

  console.log(`📁 Analyzing: ${inputPath}`);
  console.log("");

  // Step 1: Crawl codebase
  console.log("1️⃣  Crawling codebase...");
  const crawler = new CodebaseCrawler({
    rootDir: inputPath,
    excludePatterns: ["**/*.test.ts", "**/*.test.js", "**/*.spec.ts", "**/*.spec.js"],
  });
  const sourceFiles = crawler.getSourceFiles();
  console.log(`   Found ${sourceFiles.length} source files`);

  // Step 2: Discover routes
  console.log("2️⃣  Discovering routes...");
  const registry = new RouteRegistry();
  const discovery = new RouteDiscovery(crawler, registry);
  const routes = discovery.discover();
  console.log(`   Found ${routes.length} route(s)`);

  if (routes.length === 0) {
    console.log("");
    console.log("⚠️  No routes found. Make sure your Express routes are properly defined.");
    process.exit(0);
  }

  // Step 3: Analyze routes
  console.log("3️⃣  Analyzing routes...");
  const requestShapeAnalyzer = new RequestShapeAnalyzer(crawler);
  const validationParser = new ValidationParser(crawler);
  const exampleGenerator = new ExampleGenerator(12345); // Deterministic seed
  const curlGenerator = new CurlGenerator(options.baseUrl);
  const confidenceScorer = new ConfidenceScorer(crawler);

  for (const route of routes) {
    // Analyze request shape
    const requestShape = requestShapeAnalyzer.analyze(route);
    if (requestShape) {
      route.requestShape = requestShape;
    }

    // Parse validation
    const validation = validationParser.parse(route);
    if (validation) {
      route.validation = validation;
    }

    // Generate examples
    const examples = exampleGenerator.generate(requestShape, validation);
    if (examples) {
      route.examples = examples;
    }

    // Generate cURL command
    route.curlCommand = curlGenerator.generate(route, examples);

    // Calculate confidence score
    route.confidence = confidenceScorer.calculate(route, requestShape, validation);
  }

  console.log(`   Analyzed ${routes.length} route(s)`);

  // Step 4: Generate documentation
  console.log("4️⃣  Generating documentation...");
  const docGenerator = new DocGenerator();
  docGenerator.generate(routes, outputPath, format);

  const formats = format === "both" ? ["markdown", "json"] : [format];
  formats.forEach((fmt) => {
    const ext = fmt === "markdown" ? "md" : "json";
    console.log(`   Generated api-docs.${ext}`);
  });

  console.log("");
  console.log("✅ Documentation generated successfully!");
  console.log(`📄 Output: ${outputPath}`);
  console.log("");

  // Print summary
  console.log("📊 Summary:");
  console.log(`   Total routes: ${routes.length}`);
  const avgConfidence = routes.reduce((sum, r) => sum + r.confidence.total, 0) / routes.length;
  console.log(`   Average confidence: ${avgConfidence.toFixed(1)}/100`);
  console.log("");
}
