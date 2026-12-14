import React, { useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';

/**
 * Campo de contraseña con botón para mostrar/ocultar (validar) la contraseña
 * y soporte completo de autocompletado/guardado nativo del navegador.
 */
export default function PasswordInput({
  value,
  onChange,
  placeholder = '••••••••',
  showLock = false,
  className = '',
  required = false,
  minLength,
  autoComplete = 'current-password',
  name = 'password',
  id,
  disabled = false,
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      {showLock && <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />}
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        required={required}
        minLength={minLength}
        autoComplete={autoComplete}
        disabled={disabled}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={`input ${showLock ? 'pl-10' : ''} pr-10 ${className}`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        className="absolute right-2.5 top-2 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
        title={visible ? 'Ocultar contraseña' : 'Ver contraseña'}
        aria-label={visible ? 'Ocultar contraseña' : 'Ver contraseña'}
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}
