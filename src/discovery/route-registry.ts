import { Route } from "../types";

export class RouteRegistry {
  private routes: Route[] = [];

  /**
   * Register a new route
   */
  register(route: Route): void {
    this.routes.push(route);
  }

  /**
   * Get all registered routes
   */
  getAll(): Route[] {
    return [...this.routes];
  }

  /**
   * Get routes by method
   */
  getByMethod(method: string): Route[] {
    return this.routes.filter((r) => r.method.toLowerCase() === method.toLowerCase());
  }

  /**
   * Get routes by path pattern
   */
  getByPath(pathPattern: string): Route[] {
    return this.routes.filter((r) => r.path === pathPattern || r.fullPath === pathPattern);
  }

  /**
   * Find route by method and path
   */
  find(method: string, path: string): Route | undefined {
    return this.routes.find((r) => r.method.toLowerCase() === method.toLowerCase() && (r.path === path || r.fullPath === path));
  }

  /**
   * Clear all routes
   */
  clear(): void {
    this.routes = [];
  }

  /**
   * Get route count
   */
  count(): number {
    return this.routes.length;
  }
}
