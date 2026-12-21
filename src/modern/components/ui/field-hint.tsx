import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type FieldHintProps = {
  children: ReactNode;
  className?: string;
  /** Lets an input name the hint with aria-describedby. */
  id?: string;
};

export function FieldHint({ children, className, id }: FieldHintProps) {
  return (
    <p className={cn('text-xs leading-5 text-muted-foreground', className)} id={id}>
      {children}
    </p>
  );
}
