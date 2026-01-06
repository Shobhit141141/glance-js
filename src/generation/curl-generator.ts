import { Route, ExampleRequest } from "../types";

export class CurlGenerator {
  private baseUrl: string;

  constructor(baseUrl: string = "http://localhost:3000") {
    this.baseUrl = baseUrl;
  }

  /**
   * Generate cURL command for a route
   */
  generate(route: Route, example?: ExampleRequest): string {
    const method = route.method.toUpperCase();
    const url = this.buildUrl(route.fullPath, example);

    const parts: string[] = ["curl"];

    // Add method
    if (method !== "GET") {
      parts.push(`-X ${method}`);
    }

    // Add URL
    parts.push(`"${url}"`);

    // Add headers
    parts.push(...this.generateHeaders(route, example));

    // Add body for POST, PUT, PATCH
    if (["POST", "PUT", "PATCH"].includes(method) && example?.body) {
      const body = JSON.stringify(example.body, null, 2);
      parts.push(`-d '${body}'`);
    }

    return parts.join(" \\\n  ");
  }

  /**
   * Build full URL with query parameters
   */
  private buildUrl(path: string, example?: ExampleRequest): string {
    let url = `${this.baseUrl}${path}`;

    // Replace path parameters
    if (example?.params) {
      for (const [key, value] of Object.entries(example.params)) {
        url = url.replace(`:${key}`, String(value));
        url = url.replace(`{${key}}`, String(value));
      }
    }

    // Add query parameters
    if (example?.query && Object.keys(example.query).length > 0) {
      const queryParams = new URLSearchParams();
      for (const [key, value] of Object.entries(example.query)) {
        queryParams.append(key, String(value));
      }
      url += `?${queryParams.toString()}`;
    }

    return url;
  }

  /**
   * Generate headers for cURL command
   */
  private generateHeaders(_route: Route, _example?: ExampleRequest): string[] {
    const headers: string[] = [];

    // Content-Type for POST/PUT/PATCH
    if (["POST", "PUT", "PATCH"].includes(_route.method.toUpperCase())) {
      headers.push('-H "Content-Type: application/json"');
    }

    // Accept header
    headers.push('-H "Accept: application/json"');

    // Authorization placeholder
    headers.push('-H "Authorization: Bearer YOUR_TOKEN_HERE"');

    return headers;
  }

  /**
   * Set base URL
   */
  setBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl;
  }
}
