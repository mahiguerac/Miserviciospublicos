import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Loader2 } from 'lucide-react';
import { apiFetch } from '../api/client';

/**
 * Selector inteligente con búsqueda en vivo contra el servidor.
 * Ideal para tablas con miles de terceros, propiedades, suscripciones o facturas.
 */
export default function SearchableSelect({
  endpoint,
  placeholder = 'Buscar por nombre, cédula, medidor, finca...',
  value,
  selectedLabel,
  onSelect,
  renderOption,
  getLabel,
  required = false,
  autoFocus = false,
}) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pickedLabel, setPickedLabel] = useState(selectedLabel || '');
  const containerRef = useRef(null);

  useEffect(() => {
    if (!value) setPickedLabel('');
    else if (selectedLabel) setPickedLabel(selectedLabel);
  }, [value, selectedLabel]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const sep = endpoint.includes('?') ? '&' : '?';
        const data = await apiFetch(`${endpoint}${sep}q=${encodeURIComponent(query.trim())}`);
        setOptions(Array.isArray(data) ? data : []);
      } catch {
        setOptions([]);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, open, endpoint]);

  function handlePick(item) {
    const label = getLabel ? getLabel(item) : String(item.id);
    setPickedLabel(label);
    setQuery('');
    setOpen(false);
    onSelect(item);
  }

  function handleClear() {
    setPickedLabel('');
    setQuery('');
    onSelect(null);
  }

  return (
    <div ref={containerRef} className="relative">
      {value && pickedLabel ? (
        <div className="input flex items-center justify-between gap-2 bg-sky-50/70 border-sky-400">
          <span className="truncate font-medium text-slate-800 text-xs sm:text-sm">{pickedLabel}</span>
          <button
            type="button"
            onClick={handleClear}
            className="text-slate-400 hover:text-rose-600 p-0.5 shrink-0"
            title="Cambiar selección"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            className="input pl-9 pr-8"
            placeholder={placeholder}
            value={query}
            autoFocus={autoFocus}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            required={required && !value}
          />
          {loading && <Loader2 className="w-4 h-4 text-sky-600 animate-spin absolute right-3 top-3" />}
        </div>
      )}

      {open && !value && (
        <div className="absolute z-50 mt-1 w-full bg-white rounded-xl shadow-xl border border-slate-200 max-h-64 overflow-y-auto divide-y divide-slate-100">
          {loading && options.length === 0 ? (
            <div className="p-3 text-xs text-slate-400 text-center">Buscando...</div>
          ) : options.length === 0 ? (
            <div className="p-3 text-xs text-slate-400 text-center">
              Sin coincidencias para "{query}". Prueba con nombre, cédula, medidor o finca.
            </div>
          ) : (
            options.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handlePick(item)}
                className="w-full text-left px-3 py-2.5 hover:bg-sky-50 transition block"
              >
                {renderOption ? renderOption(item) : <span className="text-sm">{getLabel(item)}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
