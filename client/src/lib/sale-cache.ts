import type { QueryClient } from '@tanstack/react-query';

// Sales, dashboard and inventory pages use both structured keys and query-string URLs.
export function invalidateSaleQueries(client: QueryClient) {
  return client.invalidateQueries({
    predicate: ({ queryKey: [first, second, third] }) => {
      if (first === 'stores') return second === 'stock' && third === 'overview';
      if (first === 'stock') return second === 'movements';
      if (first === 'dashboard' || first === 'sales') return true;
      return typeof first === 'string' &&
        /^\/api\/(sales|dashboard\/metrics|stock|inventory|virtual-inventory)(?:$|[/?])/.test(first);
    },
  });
}
