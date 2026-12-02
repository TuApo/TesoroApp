# Lo que exige Windows real

Todo esto se escribió y se probó en Linux. Nada de esta lista se ha ejecutado.

| Qué | Por qué no se pudo aquí | Cómo comprobarlo |
|---|---|---|
| `instalar-nodo.ps1` completo | Sin PowerShell ni Windows; ni siquiera se ha pasado por el parser | Correrlo elevado en un PC limpio, en español y en inglés (los nombres de grupo cambian; hay caída a SID). Repetirlo: no debe duplicar nada. `-Desinstalar` debe dejar `nodo.db` |
| Firewall solo subred | `New-NetFirewallRule -RemoteAddress LocalSubnet` | Desde otro PC de la LAN responde `:8787/api/v1/nodo/info`; desde otra VLAN, no. La regla depende de que Windows clasifique bien la subred |
| Tarea programada al arrancar, sin sesión | SYSTEM + `ELECTRON_RUN_AS_NODE` | Reiniciar sin iniciar sesión: el nodo responde. Cerrar la ventana de la app: sigue respondiendo. `kill` al proceso: la tarea lo relanza (`RestartCount`) |
| Script dentro del asar | `resources\app.asar\nodo-oficina\index.js` (`build.files` de `package.json`) con `ELECTRON_RUN_AS_NODE`; `sqlite3` va en `asarUnpack` | Lanzar el `.cmd` que genera el instalador: debe arrancar, resolver `express`, `qrcode` y `sqlite3`, y servir el bundle desde el asar |
| `sqlite3` en Electron 34 | El binario de `node_modules` es de Windows. En Linux las pruebas corren con `node:sqlite` y con un `sqlite3` Linux aparte | Arrancar con `ELECTRON_RUN_AS_NODE`: debe imprimir `sqlite=sqlite3`. Electron 34 trae Node 20, sin `node:sqlite`: si `sqlite3` no carga, el nodo no arranca |
| DPAPI (`cargarLlave`) | Llama a `powershell.exe`, alcance `LocalMachine` | Se crea `llave.bin` envuelta y sobrevive al reinicio. Si cambia de máquina, no abre (esperado): lo pendiente en `op_log` queda ilegible, así que **el disco no se migra sin subir antes** |
| Permisos de `DirDatos` | `icacls` | Un usuario sin admin no puede leer `nodo.db` ni `llave.bin`. Ojo: si Electron lanza el nodo como usuario normal con esa carpeta, no tendrá acceso |
| Baliza UDP entre equipos | En el host solo probada por loopback | Dos PC de la misma LAN: la baliza llega. Wi-Fi con aislamiento de clientes la bloquea; queda la última IP conocida |
| Suspensión | `powercfg` | Tras horas sin uso, sigue respondiendo. La política del dominio puede pisarlo |
| Corte real de internet | El simulador corta el socket | Desconectar el cable del router, no el del PC. Un DNS que tarda mucho o un portal cautivo son casos distintos del simulador |
| Firma contra ms-turnos real | `ms-turnos` V13 no está desplegado | El simulador implementa §9.1 según el texto; contrastado con `FirmaNodo.java` solo por lectura. Hace falta una corrida nodo ↔ ms-turnos real |
