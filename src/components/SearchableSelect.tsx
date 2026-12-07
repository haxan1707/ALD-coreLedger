import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

export interface SearchableSelectOption {
  value: string;
  label: string;
  subLabel?: string;
  searchText: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  id: string;
  value: string;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  emptyText?: string;
  noResultsText?: string;
  maxVisible?: number;
  onChange: (value: string) => void;
}

function normalizeCompact(text: string): string {
  return text.toLowerCase().replace(/[\s-]+/g, '');
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  value,
  options,
  placeholder = 'Select...',
  searchPlaceholder = 'Type to search...',
  disabled = false,
  emptyText = 'No options available.',
  noResultsText = 'No matching records found.',
  maxVisible = 150,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  // Close when disabled becomes true
  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setQuery('');
    }
  }, [disabled, open]);

  // Outside click and Escape key close
  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  // Auto-focus search input ONLY when dropdown opens
  useEffect(() => {
    if (open) {
      setQuery('');
      const frame = requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [open]);

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return options;
    const compactQuery = normalizeCompact(trimmed);
    return options.filter((opt) => {
      const hay = opt.searchText.toLowerCase();
      if (hay.includes(trimmed)) return true;
      if (compactQuery.length >= 2 && normalizeCompact(hay).includes(compactQuery)) {
        return true;
      }
      return false;
    });
  }, [options, query]);

  const visibleOptions = useMemo(
    () => filteredOptions.slice(0, maxVisible),
    [filteredOptions, maxVisible]
  );

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => !prev);
  };

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={handleToggle}
          className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-left text-sm font-mono transition-colors ${
            disabled
              ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              : open
                ? 'border-blue-600 bg-white text-slate-900 ring-1 ring-blue-600'
                : 'border-slate-300 bg-white text-slate-900 hover:border-slate-400 focus:border-blue-600 focus:outline-none'
          }`}
        >
          <span className={`truncate ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {selectedOption && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Clear ${id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelect('');
                }}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
      </div>

      {open && (
        <div
          className="absolute z-40 mt-1.5 w-full min-w-[260px] rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden"
          role="dialog"
          aria-label={searchPlaceholder}
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div
            role="listbox"
            aria-labelledby={id}
            className="max-h-60 overflow-y-auto divide-y divide-slate-100"
          >
            {options.length === 0 ? (
              <div className="px-3.5 py-3 text-xs text-slate-500 text-center">{emptyText}</div>
            ) : visibleOptions.length === 0 ? (
              <div className="px-3.5 py-3 text-xs text-slate-500 text-center">{noResultsText}</div>
            ) : (
              visibleOptions.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onClick={() => handleSelect(opt.value)}
                    className={`w-full px-3.5 py-2 text-left text-xs transition-colors flex flex-col gap-0.5 ${
                      opt.disabled
                        ? 'text-slate-400 bg-slate-50 cursor-not-allowed'
                        : isSelected
                          ? 'bg-blue-50 text-blue-900 font-semibold'
                          : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="font-mono truncate">{opt.label}</span>
                    {opt.subLabel && (
                      <span className="text-[11px] text-slate-500 truncate">{opt.subLabel}</span>
                    )}
                  </button>
                );
              })
            )}
            {filteredOptions.length > maxVisible && (
              <div className="px-3.5 py-2 text-[11px] text-slate-500 bg-slate-50 text-center">
                Showing {maxVisible} of {filteredOptions.length} matches — keep typing to narrow results
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
