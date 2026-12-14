import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function PaginationBar({ page = 1, limit = 50, total = 0, onPageChange, onLimitChange }) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const start = total === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-slate-100 text-xs text-slate-600">
      <div className="flex items-center gap-3">
        <span>
          Mostrando <strong className="text-slate-900">{start.toLocaleString('es-CO')}–{end.toLocaleString('es-CO')}</strong> de{' '}
          <strong className="text-slate-900">{Number(total).toLocaleString('es-CO')}</strong> registros
        </span>
        {onLimitChange && (
          <select
            className="border border-slate-200 rounded-lg px-2 py-1 bg-white text-slate-700 font-medium"
            value={limit}
            onChange={(e) => onLimitChange(Number(e.target.value))}
          >
            <option value={50}>50 / pág</option>
            <option value={100}>100 / pág</option>
            <option value={200}>200 / pág</option>
          </select>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Anterior
        </button>
        <span className="px-2 font-semibold text-slate-700">
          Página {page.toLocaleString('es-CO')} de {totalPages.toLocaleString('es-CO')}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Siguiente <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
