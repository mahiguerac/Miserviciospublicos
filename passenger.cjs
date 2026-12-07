// Punto de entrada compatible con cPanel Phusion Passenger (CommonJS -> ESM)
import('./server/index.js').catch((err) => {
  console.error('Error iniciando MiServiciosPublicos:', err);
  process.exit(1);
});
