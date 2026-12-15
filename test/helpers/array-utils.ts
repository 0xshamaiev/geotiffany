function isArrayLike(value: unknown): value is ArrayLike<unknown> {
  return typeof value === 'object' && value !== null && 'length' in value;
}

export function chunk<T extends ArrayLike<unknown>>(
  iterable: T,
  length: number,
): Array<Array<T[number]>> {
  const results: Array<Array<T[number]>> = [];
  for (let i = 0; i < iterable.length; i += length) {
    const group: Array<T[number]> = [];
    for (let j = i; j < i + length; j++) {
      group.push(iterable[j]);
    }
    results.push(group);
  }
  return results;
}

export function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

export function toArray<T extends ArrayLike<unknown>>(iterable: T): Array<T[number]> {
  return Array.from(iterable);
}

export function toArrayRecursively(input: unknown): unknown {
  if (isArrayLike(input)) {
    return Array.from(input, toArrayRecursively);
  }
  return input;
}
