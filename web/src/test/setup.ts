import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { ReadableStream } from 'node:stream/web';

afterEach(() => cleanup());
Object.defineProperty(globalThis, 'ReadableStream', { configurable: true, writable: true, value: ReadableStream });
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
