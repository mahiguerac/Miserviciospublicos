import React, { useEffect, useRef, useState } from 'react';
import {
  DatabaseBackup, Download, ShieldCheck, Upload, Server, RefreshCw,
  CheckCircle2, AlertTriangle, Wrench, Loader2, FileArchive, Trash2, X
} from 'lucide-react';
import { apiFetch, apiDownload, fmtDate, fmtMoney, getToken } from '../../api/client';

export default function BackupsPage() {
  const [tenants, setTenants] = useState([]);
  const [backups, setBackups] = useState([]);
  const [serverFilesInfo, setServerFilesInfo] = useState({ archivos: [], pg_restore_disponible: true });
  const [busyId, setBusyId] = useState(null);
  const [migrating, setMigrating] = useState(false);

  // Estado del importador web
  const [targetCodigo, setTargetCodigo] = useState('');
  const [crearNuevo, setCrearNuevo] = useState(false);
  const [nuevoCodigo, setNuevoCodigo] = useState('');
  const [adminData, setAdminData] = useState({ admin_nombre: '', admin_username: '', admin_email: '', admin_password: '' });
  const [origen, setOrigen] = useState('UPLOAD'); // UPLOAD | SERVER
  const [selectedFile, setSelectedFile] = useState(null);
  const [serverFile, setServerFile] = useState('');
  const [importJob, setImportJob] = useState(null);
  const pollRef = useRef(null);
  const fileInputRef = useRef(null);

  // Estado del modal de limpieza de BD de pruebas
  const [cleanModal, setCleanModal] = useState(null);
  const [cleanConfirmCode, setCleanConfirmCode] = useState('');
  const [cleanCrearBase, setCleanCrearBase] = useState(false);
  const [cleaningBusy, setCleaningBusy] = useState(false);

  async function ejecutarLimpiezaBD(e) {
    e.preventDefault();
    if (!cleanModal) return;
    setCleaningBusy(true);
    try {
      const r = await apiFetch(`/superadmin/tenants/${cleanModal.id}/limpiar-datos`, {
        method: 'POST',
        body: {
          confirmacion_codigo: cleanConfirmCode.trim(),
          crear_estructura_basica: cleanCrearBase,
        },
      });
      alert(
        `Base de datos operativa de "${r.tenant.codigo}" limpiada.\nRegistros eliminados: ${r.total_eliminados.toLocaleString('es-CO')}.${
          r.estructura_basica_creada ? '\nSe dejó creada la estructura básica (Ciclo Único + Período 1 + Tarifas base) lista para pruebas.' : '\nEl acueducto quedó en cero, listo para restaurar un backup.'
        }`
      );
      setCleanModal(null);
      setCleanConfirmCode('');
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setCleaningBusy(false);
    }
  }

  const load = () => {
    apiFetch('/superadmin/tenants').then((rows) => {
      setTenants(rows);
      if (rows.length > 0 && !targetCodigo && !crearNuevo) {
        setTargetCodigo(rows[0].codigo);
      }
    });
    apiFetch('/superadmin/backups').then(setBackups);
    apiFetch('/superadmin/backups/archivos-servidor').then((d) => {
      setServerFilesInfo(d);
      if (d.archivos?.length > 0 && !serverFile) {
        setServerFile(d.archivos[0].nombre);
      }
    });
  };

  useEffect(() => {
    load();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  async function descargarBackup(t) {
    setBusyId(t.id);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await apiDownload(`/superadmin/backups/${t.id}/download`, `backup_${t.codigo.toLowerCase()}_${stamp}.json`, 'POST');
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function actualizarEsquemaBD() {
    if (!confirm('¿Ejecutar actualización de estructura e índices de la base de datos? (Es 100% seguro y no borra datos)')) return;
    setMigrating(true);
    try {
      const r = await apiFetch('/superadmin/backups/migrar-esquema', { method: 'POST' });
      alert(r.message || 'Base de datos actualizada.');
    } catch (err) {
      alert(err.message);
    } finally {
      setMigrating(false);
    }
  }

  function startPollingJob(jobId, initialJob) {
    setImportJob((prev) => ({
      ...initialJob,
      progreso: Math.max(prev?.progreso || 0, initialJob.progreso || 20),
    }));
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const st = await apiFetch(`/superadmin/backups/importar/${jobId}`);
        setImportJob(st);
        if (st.status === 'DONE' || st.status === 'ERROR') {
          clearInterval(pollRef.current);
          pollRef.current = null;
          if (st.status === 'DONE') load();
        }
      } catch {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }, 1500);
  }

  function uploadWithProgress(formData, codigoFinal) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/superadmin/backups/importar', true);
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const uploadPct = Math.round((ev.loaded / ev.total) * 100);
          const barPct = Math.max(2, Math.min(20, Math.round((ev.loaded / ev.total) * 20)));
          const loadedMb = (ev.loaded / (1024 * 1024)).toFixed(1);
          const totalMb = (ev.total / (1024 * 1024)).toFixed(1);
          setImportJob({
            tenant_codigo: codigoFinal,
            status: 'RUNNING',
            fase: uploadPct < 100
              ? `Subiendo archivo al servidor... ${uploadPct}% (${loadedMb} / ${totalMb} MB)`
              : 'Archivo recibido en servidor. Analizando respaldo...',
            progreso: barPct,
          });
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new Error(data.error || `Error HTTP ${xhr.status}`));
        } catch {
          reject(new Error(`Error HTTP ${xhr.status} al subir archivo`));
        }
      };

      xhr.onerror = () => reject(new Error('Error de red al subir el archivo al servidor'));
      xhr.send(formData);
    });
  }

  async function iniciarImportacion(e) {
    e.preventDefault();
    const codigoFinal = (crearNuevo ? nuevoCodigo : targetCodigo).trim().toUpperCase();
    if (!codigoFinal) return alert('Indique el acueducto destino o el código del nuevo acueducto.');
    if (origen === 'UPLOAD' && !selectedFile) return alert('Seleccione un archivo de respaldo desde su equipo.');
    if (origen === 'SERVER' && !serverFile) return alert('Seleccione un archivo disponible en el servidor.');
    if (!confirm(`¿Importar backup en el acueducto "${codigoFinal}"? Se reemplazará la data operativa de prueba de ese acueducto por el historial completo del respaldo.`)) {
      return;
    }

    const fd = new FormData();
    fd.append('tenant_codigo', codigoFinal);
    if (origen === 'UPLOAD') {
      fd.append('archivo', selectedFile);
    } else {
      fd.append('server_file', serverFile);
    }
    if (crearNuevo && adminData.admin_username && adminData.admin_email && adminData.admin_password) {
      fd.append('admin_nombre', adminData.admin_nombre || `Admin ${codigoFinal}`);
      fd.append('admin_username', adminData.admin_username);
      fd.append('admin_email', adminData.admin_email);
      fd.append('admin_password', adminData.admin_password);
    }

    // Mostrar barra de progreso inmediatamente antes de iniciar la petición HTTP
    setImportJob({
      tenant_codigo: codigoFinal,
      status: 'RUNNING',
      fase: origen === 'UPLOAD' ? 'Iniciando subida del archivo...' : 'Iniciando lectura del respaldo en el servidor...',
      progreso: 2,
    });

    try {
      const job = origen === 'UPLOAD'
        ? await uploadWithProgress(fd, codigoFinal)
        : await apiFetch('/superadmin/backups/importar', { method: 'POST', body: fd });
      startPollingJob(job.id, job);
    } catch (err) {
      setImportJob({
        tenant_codigo: codigoFinal,
        status: 'ERROR',
        fase: 'No se pudo iniciar la importación',
        progreso: 0,
        error: err.message,
      });
    }
  }

  const isImporting = importJob?.status === 'RUNNING';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Backups e Importación por Acueducto</h2>
          <p className="text-sm text-slate-500">Carga respaldos históricos completos (Porro/AppFuture) para migrar o validar acueductos y descarga copias aisladas.</p>
        </div>
        <button onClick={actualizarEsquemaBD} disabled={migrating} className="btn-secondary">
          <Wrench className="w-4 h-4" /> {migrating ? 'Actualizando BD...' : 'Actualizar Estructura BD'}
        </button>
      </div>

      {/* Tarjeta de Importación Histórica desde Web */}
      <form onSubmit={iniciarImportacion} className="card border-sky-200 bg-sky-50/40 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900">Importar Backup Histórico (Porro / AppFuture)</h3>
              <p className="text-xs text-slate-500">Soporta archivos <code>.backup</code> (PGDMP), <code>.sql</code> y <code>.sql.gz</code> sin usar terminal.</p>
            </div>
          </div>
          <span className="badge bg-emerald-100 text-emerald-800">
            <CheckCircle2 className="w-3.5 h-3.5 mr-1 inline" /> Lector nativo PGDMP / SQL / GZ activo
          </span>
        </div>

        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>Reemplazo completo al restaurar:</strong> cuando importas un backup sobre un acueducto existente, se limpia automáticamente el <strong>100% de su información operativa previa</strong> (terceros, predios, suscripciones, lecturas, facturas, recaudos, rutas y contabilidad) y se reemplaza por los datos del respaldo, conservando los usuarios de acceso y configuración SaaS.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">Acueducto Destino *</label>
            <select
              className="input bg-white"
              value={crearNuevo ? '__NEW__' : targetCodigo}
              disabled={isImporting}
              onChange={(e) => {
                if (e.target.value === '__NEW__') {
                  setCrearNuevo(true);
                } else {
                  setCrearNuevo(false);
                  setTargetCodigo(e.target.value);
                }
              }}
            >
              {tenants.map((t) => (
                <option key={t.id} value={t.codigo}>
                  {t.codigo} — {t.nombre} ({Number(t.total_suscripciones || 0).toLocaleString('es-CO')} suscr.)
                </option>
              ))}
              <option value="__NEW__">+ Crear nuevo acueducto desde el backup</option>
            </select>
          </div>

          <div>
            <label className="label">Origen del Archivo de Respaldo</label>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isImporting}
                onClick={() => {
                  setOrigen('UPLOAD');
                  fileInputRef.current?.click();
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 ${
                  origen === 'UPLOAD' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" /> Subir desde mi PC
              </button>
              <button
                type="button"
                disabled={isImporting}
                onClick={() => setOrigen('SERVER')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 ${
                  origen === 'SERVER' ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                <Server className="w-3.5 h-3.5" /> Archivo en Servidor ({serverFilesInfo.archivos?.length || 0})
              </button>
            </div>
          </div>
        </div>

        {crearNuevo && (
          <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
            <p className="text-xs font-bold text-sky-700 uppercase">Datos del Nuevo Acueducto y Administrador Inicial (opcional)</p>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input
                className="input"
                required
                placeholder="Código único (ej. CHIAESP)"
                value={nuevoCodigo}
                onChange={(e) => setNuevoCodigo(e.target.value.toUpperCase())}
              />
              <input
                className="input"
                placeholder="Nombre Admin"
                value={adminData.admin_nombre}
                onChange={(e) => setAdminData({ ...adminData, admin_nombre: e.target.value })}
              />
              <input
                className="input"
                placeholder="Usuario Admin"
                value={adminData.admin_username}
                onChange={(e) => setAdminData({ ...adminData, admin_username: e.target.value })}
              />
              <input
                className="input"
                type="email"
                placeholder="Correo Admin"
                value={adminData.admin_email}
                onChange={(e) => setAdminData({ ...adminData, admin_email: e.target.value })}
              />
              <input
                className="input"
                type="password"
                placeholder="Clave Admin"
                value={adminData.admin_password}
                onChange={(e) => setAdminData({ ...adminData, admin_password: e.target.value })}
              />
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          disabled={isImporting}
          onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
          className="hidden"
        />

        {origen === 'UPLOAD' ? (
          <div>
            <label className="label">Archivo de respaldo seleccionado (.backup, .sql, .sql.gz o sin extensión)</label>
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white border-2 border-dashed border-sky-300 hover:border-sky-500 text-left transition disabled:opacity-50"
            >
              <div className="flex items-center gap-3 min-w-0">
                <FileArchive className="w-5 h-5 text-sky-600 shrink-0" />
                <div className="min-w-0">
                  {selectedFile ? (
                    <>
                      <p className="text-sm font-bold text-slate-900 truncate">{selectedFile.name}</p>
                      <p className="text-xs text-slate-500">{(selectedFile.size / (1024 * 1024)).toFixed(2)} MB — Clic aquí para cambiar archivo</p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-sky-700">Haz clic aquí para elegir el archivo desde tu PC</p>
                      <p className="text-xs text-slate-400">Ejemplo: sanjorge-3-8-26 o riofrio-3-8-26</p>
                    </>
                  )}
                </div>
              </div>
              <span className="btn-secondary text-xs py-1.5 px-3 shrink-0">Elegir Archivo</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[260px]">
              <label className="label">Archivo disponible en <code>backups/importar/</code></label>
              <select className="input bg-white" disabled={isImporting} value={serverFile} onChange={(e) => setServerFile(e.target.value)}>
                <option value="">Seleccione un archivo...</option>
                {(serverFilesInfo.archivos || []).map((f) => (
                  <option key={f.nombre} value={f.nombre}>
                    {f.nombre} ({(f.tamano_bytes / (1024 * 1024)).toFixed(2)} MB)
                  </option>
                ))}
              </select>
            </div>
            <button type="button" onClick={load} className="btn-secondary">
              <RefreshCw className="w-4 h-4" /> Refrescar lista
            </button>
          </div>
        )}

        <div className="flex justify-end">
          <button type="submit" disabled={isImporting} className="btn-primary">
            {isImporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {isImporting ? 'Procesando respaldo...' : 'Importar y Validar Backup'}
          </button>
        </div>

        {/* Barra de progreso inmediata y resumen */}
        {importJob && (
          <div className={`p-4 rounded-xl border space-y-3 ${importJob.status === 'ERROR' ? 'bg-rose-50 border-rose-200' : importJob.status === 'DONE' ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-sky-300 shadow-sm'}`}>
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-2">
                {importJob.status === 'RUNNING' && <Loader2 className="w-4 h-4 text-sky-600 animate-spin" />}
                {importJob.status === 'DONE' && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                {importJob.status === 'ERROR' && <AlertTriangle className="w-4 h-4 text-rose-600" />}
                <span>{importJob.tenant_codigo}: {importJob.fase}</span>
              </span>
              <span>{importJob.progreso}%</span>
            </div>
            <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  importJob.status === 'ERROR' ? 'bg-rose-500' : importJob.status === 'DONE' ? 'bg-emerald-600' : 'bg-sky-600 animate-pulse'
                }`}
                style={{ width: `${Math.max(4, importJob.progreso || 0)}%` }}
              />
            </div>

            {importJob.error && <p className="text-xs text-rose-700 font-medium">{importJob.error}</p>}

            {importJob.resumen && (
              <div className="space-y-2 pt-1 text-xs">
                <p className="font-bold text-emerald-900">{importJob.resumen.tenant_nombre} ({importJob.resumen.formato_origen})</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
                  {[
                    ['Terceros', importJob.resumen.conteos.terceros],
                    ['Propiedades', importJob.resumen.conteos.propiedades],
                    ['Suscripciones', importJob.resumen.conteos.suscripciones],
                    ['Períodos', importJob.resumen.conteos.periodos],
                    ['Lecturas', importJob.resumen.conteos.lecturas],
                    ['Facturas', importJob.resumen.conteos.facturas],
                    ['Recaudos', importJob.resumen.conteos.recaudos],
                    ['Cartera Activa', fmtMoney(importJob.resumen.cartera_activa.cartera_total)],
                  ].map(([lbl, val]) => (
                    <div key={lbl} className="bg-white rounded-lg p-2 border border-emerald-200">
                      <p className="text-[10px] text-slate-500 uppercase">{lbl}</p>
                      <p className="font-extrabold text-slate-900">{typeof val === 'number' ? val.toLocaleString('es-CO') : val}</p>
                    </div>
                  ))}
                </div>
                {importJob.resumen.observaciones?.length > 0 && (
                  <p className="text-[11px] text-slate-600">
                    <b>Observaciones normalizadas:</b> {importJob.resumen.observaciones.join(' • ')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </form>

      {/* Tarjetas por acueducto con conteo real de registros */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {tenants.map((t) => (
          <div key={t.id} className="card flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <DatabaseBackup className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 truncate">{t.codigo} — {t.nombre}</p>
                <p className="text-xs text-slate-500">
                  <b>{Number(t.total_suscripciones || 0).toLocaleString('es-CO')}</b> suscr. •{' '}
                  <b>{Number(t.total_terceros || 0).toLocaleString('es-CO')}</b> terceros •{' '}
                  <b>{Number(t.total_facturas || 0).toLocaleString('es-CO')}</b> facturas
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                onClick={() => descargarBackup(t)}
                disabled={busyId === t.id}
                className="btn-primary text-xs"
              >
                <Download className="w-4 h-4" /> {busyId === t.id ? 'Generando...' : 'Descargar JSON'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCleanModal(t);
                  setCleanConfirmCode('');
                  setCleanCrearBase(false);
                }}
                className="btn-danger text-xs"
                title="Limpiar datos de pruebas de este acueducto"
              >
                <Trash2 className="w-4 h-4" /> Limpiar BD Pruebas
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Historial de backups generados o importados */}
      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-600" /> Historial de Backups Generados e Importaciones
        </h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Acueducto</th>
              <th className="py-2">Archivo</th>
              <th className="py-2">Operación</th>
              <th className="py-2">Registros</th>
              <th className="py-2">Tamaño</th>
              <th className="py-2">Ejecutado Por</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {backups.length === 0 ? (
              <tr><td colSpan={7} className="py-6 text-center text-slate-400">Aún no se han registrado operaciones de backup.</td></tr>
            ) : backups.map((b) => (
              <tr key={b.id}>
                <td className="py-2.5 text-xs">{fmtDate(b.created_at)}</td>
                <td className="py-2.5 font-semibold text-sky-700">{b.tenant_codigo}</td>
                <td className="py-2.5 font-mono text-xs">{b.nombre_archivo}</td>
                <td className="py-2.5">
                  <span className={`badge ${b.formato === 'IMPORT_PORRO' ? 'bg-sky-100 text-sky-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {b.formato}
                  </span>
                </td>
                <td className="py-2.5 font-semibold">{Number(b.total_registros || 0).toLocaleString('es-CO')}</td>
                <td className="py-2.5 text-xs">{(Number(b.tamano_bytes) / 1024).toFixed(1)} KB</td>
                <td className="py-2.5 text-xs">{b.creado_por_nombre || 'Superadmin'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modal Limpiar BD Pruebas de Acueducto */}
      {cleanModal && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <form onSubmit={ejecutarLimpiezaBD} className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-lg font-extrabold text-rose-700 flex items-center gap-2">
                <Trash2 className="w-5 h-5" /> Limpiar BD del Acueducto
              </h3>
              <button type="button" onClick={() => setCleanModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
              <p className="font-bold">¡Atención! Acción irreversible sobre datos operativos.</p>
              <p>
                Se eliminarán todos los terceros, propiedades, suscripciones, lecturas, facturas, recaudos, rutas, acuerdos, multas, tarifas y contabilidad de{' '}
                <strong>{cleanModal.codigo} — {cleanModal.nombre}</strong>.
              </p>
              <p className="text-rose-700">Los usuarios de acceso, configuración SaaS y auditoría se conservan.</p>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={cleanCrearBase}
                onChange={(e) => setCleanCrearBase(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-sky-600"
              />
              <span>
                <strong>Crear estructura básica después de limpiar</strong> (Ciclo Único, Período 1 activo y Tarifa base). Déjalo desmarcado si vas a restaurar un backup.
              </span>
            </label>

            <div>
              <label className="label">
                Escribe <span className="font-mono font-extrabold text-rose-700">{cleanModal.codigo}</span> para confirmar *
              </label>
              <input
                required
                className="input font-mono uppercase"
                value={cleanConfirmCode}
                onChange={(e) => setCleanConfirmCode(e.target.value.toUpperCase())}
                placeholder={cleanModal.codigo}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCleanModal(null)} className="btn-secondary">Cancelar</button>
              <button
                type="submit"
                disabled={cleaningBusy || cleanConfirmCode.trim().toUpperCase() !== String(cleanModal.codigo).toUpperCase()}
                className="btn-danger"
              >
                {cleaningBusy ? 'Limpiando BD...' : 'Confirmar Limpieza Total'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
