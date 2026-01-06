import { faker } from '@faker-js/faker';
import { ExampleRequest, RequestShape, ValidationSchema, ZodSchema } from '../types';

export class ExampleGenerator {
  private seed: number;

  constructor(seed: number = 12345) {
    this.seed = seed;
    faker.seed(this.seed);
  }

  /**
   * Generate example request for a route
   */
  generate(
    requestShape?: RequestShape,
    validation?: ValidationSchema
  ): ExampleRequest | undefined {
    const example: ExampleRequest = {};

    // Use validation schema if available, otherwise fall back to request shape
    if (validation) {
      if (validation.body) {
        example.body = this.generateFromZodSchema(validation.body);
      }
      if (validation.query) {
        example.query = this.generateFromZodSchema(validation.query);
      }
      if (validation.params) {
        example.params = this.generateFromZodSchema(validation.params);
      }
    } else if (requestShape) {
      if (requestShape.body) {
        example.body = this.generateFromRequestShape(requestShape.body);
      }
      if (requestShape.query) {
        example.query = this.generateFromRequestShape(requestShape.query);
      }
      if (requestShape.params) {
        example.params = this.generateFromRequestShape(requestShape.params);
      }
    }

    return Object.keys(example).length > 0 ? example : undefined;
  }

  /**
   * Generate example from Zod schema
   */
  private generateFromZodSchema(schema: ZodSchema): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    if (schema.type === 'object' && schema.properties) {
      for (const [key, value] of Object.entries(schema.properties)) {
        result[key] = this.generateValueFromZodSchema(value, key);
      }
    }

    return result;
  }

  /**
   * Generate a single value from Zod schema
   */
  private generateValueFromZodSchema(
    schema: ZodSchema,
    fieldName: string
  ): unknown {
    const constraints = schema.constraints;

    switch (schema.type) {
      case 'string':
        return this.generateString(fieldName, constraints);

      case 'number':
        return this.generateNumber(fieldName, constraints);

      case 'boolean':
        return faker.datatype.boolean();

      case 'array':
        if (schema.items) {
          return [
            this.generateValueFromZodSchema(schema.items, fieldName),
            this.generateValueFromZodSchema(schema.items, fieldName),
          ];
        }
        return [];

      case 'object':
        return this.generateFromZodSchema(schema);

      case 'union':
        // For union types, generate the first option
        return 'string';

      default:
        return this.generateString(fieldName, constraints);
    }
  }

  /**
   * Generate example from request shape (heuristic-based)
   */
  private generateFromRequestShape(
    shape: Record<string, { type: string; required: boolean; description?: string; constraints?: any }>
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, field] of Object.entries(shape)) {
      if (field.required) {
        result[key] = this.generateValueByType(key, field.type, field.constraints);
      }
    }

    return result;
  }

  /**
   * Generate value based on type
   */
  private generateValueByType(
    fieldName: string,
    type: string,
    constraints?: any
  ): unknown {
    switch (type.toLowerCase()) {
      case 'string':
        return this.generateString(fieldName, constraints);

      case 'number':
        return this.generateNumber(fieldName, constraints);

      case 'boolean':
        return faker.datatype.boolean();

      case 'array':
        return [this.generateString(fieldName), this.generateString(fieldName)];

      case 'object':
        return {};

      default:
        return this.generateString(fieldName, constraints);
    }
  }

  /**
   * Generate string value with heuristics based on field name
   */
  private generateString(fieldName: string, constraints?: any): string {
    const lower = fieldName.toLowerCase();

    // Apply constraints if available
    if (constraints) {
      if (constraints.enum && constraints.enum.length > 0) {
        return faker.helpers.arrayElement(constraints.enum);
      }

      if (constraints.format === 'email') {
        return faker.internet.email();
      }

      if (constraints.format === 'url') {
        return faker.internet.url();
      }

      if (constraints.format === 'uuid') {
        return faker.string.uuid();
      }

      if (constraints.pattern) {
        // Try to generate based on common patterns
        if (constraints.pattern.includes('email')) {
          return faker.internet.email();
        }
      }
    }

    // Heuristic-based generation
    if (lower.includes('email')) {
      return faker.internet.email();
    }

    if (lower.includes('url') || lower.includes('link')) {
      return faker.internet.url();
    }

    if (lower.includes('phone')) {
      return faker.phone.number();
    }

    if (lower.includes('name')) {
      if (lower.includes('first')) {
        return faker.person.firstName();
      }
      if (lower.includes('last')) {
        return faker.person.lastName();
      }
      return faker.person.fullName();
    }

    if (lower.includes('address')) {
      return faker.location.streetAddress();
    }

    if (lower.includes('city')) {
      return faker.location.city();
    }

    if (lower.includes('country')) {
      return faker.location.country();
    }

    if (lower.includes('zip') || lower.includes('postal')) {
      return faker.location.zipCode();
    }

    if (lower.includes('date') || lower.includes('time')) {
      return faker.date.recent().toISOString();
    }

    if (lower.includes('id')) {
      return faker.string.uuid();
    }

    if (lower.includes('description') || lower.includes('bio')) {
      return faker.lorem.sentence();
    }

    if (lower.includes('title')) {
      return faker.lorem.words(3);
    }

    if (lower.includes('password')) {
      return faker.internet.password();
    }

    if (lower.includes('username') || lower.includes('user')) {
      return faker.internet.userName();
    }

    // Default string generation with length constraints
    const minLength = constraints?.min || 1;
    const maxLength = constraints?.max || 50;
    const length = faker.number.int({ min: minLength, max: maxLength });

    return faker.string.alpha(length);
  }

  /**
   * Generate number value
   */
  private generateNumber(fieldName: string, constraints?: any): number {
    const lower = fieldName.toLowerCase();

    let min = constraints?.min ?? 0;
    let max = constraints?.max ?? 100;

    // Adjust based on field name
    if (lower.includes('age')) {
      min = 18;
      max = 100;
    } else if (lower.includes('price') || lower.includes('cost') || lower.includes('amount')) {
      min = 0;
      max = 10000;
    } else if (lower.includes('count') || lower.includes('quantity')) {
      min = 0;
      max = 100;
    } else if (lower.includes('rating') || lower.includes('score')) {
      min = 1;
      max = 5;
    }

    return faker.number.int({ min, max });
  }
}

