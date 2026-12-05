import React from 'react';
import type { TokenStatus } from '../types';

const STATUS_CONFIG: Record<TokenStatus, { label: string; colorClass: string }> = {
  in_consultation: { label: 'In Consultation', colorClass: 'text-[#2563EB] font-semibold' },
  called: { label: 'Called', colorClass: 'text-[#2563EB] font-semibold' },
  ready: { label: 'Ready (Next)', colorClass: 'text-[#16A36A] font-semibold' },
  approaching: { label: 'Approaching', colorClass: 'text-[#B45309] font-medium' },
  waiting: { label: 'Waiting', colorClass: 'text-[#64748B] font-medium' },
  recalled: { label: 'Recalled', colorClass: 'text-[#2563EB] font-medium' },
  paused: { label: 'Paused', colorClass: 'text-[#B45309] font-medium' },
  completed: { label: 'Completed', colorClass: 'text-[#16A36A] font-medium' },
  absent: { label: 'Absent', colorClass: 'text-[#DC5454] font-medium' },
  cancelled: { label: 'Cancelled', colorClass: 'text-[#64748B] line-through' },
};

export const TokenStatusText: React.FC<{ status: TokenStatus }> = ({ status }) => {
  const cfg = STATUS_CONFIG[status] || { label: status, colorClass: 'text-[#64748B]' };
  return <span className={`text-xs whitespace-nowrap ${cfg.colorClass}`}>{cfg.label}</span>;
};

export function formatTimeIst(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '—';
  }
}

export function formatDateIst(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}
