<div align="center">

<img src="assets/app-icon.png" alt="Ícono de Lite Explorer" width="128" height="128" />

# Lite Explorer

### Un explorador de archivos tranquilo y con sensación nativa para tu escritorio.

Hecho con Tauri, SvelteKit y TypeScript.

[English](README.md) · **Español**

![Vista general de Lite Explorer](assets/preview-overview.webp)

</div>

## Menos adornos. Más espacio para tus archivos.

Lite Explorer es un explorador de archivos de escritorio experimental con un
diseño familiar inspirado en macOS: navegación rápida, una barra de
herramientas enfocada y un área de contenido amplia. Su [CLI y servidor MCP
integrados](#cli-y-mcp-para-agentes) permiten a los agentes consultar archivos
locales en modo de solo lectura.

## CLI y MCP para agentes

Abre una carpeta local y selecciona **CLI & MCP** junto a **Terminal**, o busca
`CLI` en la paleta de comandos. Copia un comando listo para ejecutar o elige
**Agent prompt** para copiar instrucciones con las rutas del ejecutable y la
carpeta. **Codex MCP** y **MCP JSON** configuran las mismas operaciones por stdio.

El ejecutable de escritorio también funciona como CLI. En la terminal integrada
de macOS o Linux prueba `"$LITE_EXPLORER" list --root "$PWD"`. En PowerShell usa
`& $env:LITE_EXPLORER list --root $PWD.Path | Out-String`. Si llamas al ejecutable
desde otro proceso, puedes mantener la ventana cerrada.

### Instalación automática de la CLI

- **Windows** instala `lite-explorer.exe` en la carpeta `bin` de la aplicación y
  la añade al `PATH` de tu usuario o del equipo, según el alcance del instalador.
  La desinstalación retira la entrada añadida por Lite Explorer.
- **macOS** ofrece un paquete `.pkg` para todo el equipo que crea
  `/usr/local/bin/lite-explorer`. Con el DMG, copia la app y ábrela una vez.
- **Linux** incluye `/usr/bin/lite-explorer` en los paquetes DEB y RPM.
  Guarda la AppImage en su ubicación definitiva y ábrela una vez.

En el primer inicio desde una copia del DMG o una AppImage, la app crea
`~/.local/bin/lite-explorer` y, si hace falta, añade ese directorio al final
del `PATH` en el perfil de zsh, bash, fish o sh. Conserva los comandos existentes
y los perfiles enlazados. Si tu perfil está gestionado, agrega esa ruta a mano
o usa la ruta absoluta desde **CLI & MCP**. Para deshacer la instalación de
usuario, elimina el enlace y la línea marcada con `# Lite Explorer`.

Abre una terminal nueva o reinicia el agente para que lea el `PATH` actualizado.
Prueba estos ejemplos en un proyecto con un README.

```sh
lite-explorer --help --json
lite-explorer list --root "$PWD"
lite-explorer search --root "$PWD" readme
lite-explorer info --root "$PWD" README.md
lite-explorer read --root "$PWD" README.md
```

- Usa una ruta absoluta en `--root` y rutas relativas para los elementos.
  Escribe `--` antes de los nombres que empiecen con guion. Se incluyen los archivos ocultos.
- `list [carpeta]` devuelve hasta 200 elementos. Pasa el valor de `nextOffset`
  a `--offset` hasta recibir `null`. `search <texto> [carpeta]` busca nombres
  en subcarpetas sin distinguir mayúsculas, hasta 200 coincidencias o 20 000 elementos.
- `info` devuelve tipo, tamaño y fecha de modificación. `read` permite leer hasta
  64 KiB de texto UTF-8. Consulta `truncated` al leer y buscar.
- Los comandos de archivos escriben un objeto JSON en stdout al terminar con éxito
  (código 0). Los errores se escriben en stderr como JSON (1 si falla la operación,
  2 si los argumentos son inválidos).

La raíz se aplica a cada ejecución. Un agente con acceso a la terminal puede
elegir otra raíz. Para fijar una carpeta, dale al cliente solo la conexión MCP
iniciada con `lite-explorer mcp --root "$PWD"`. Elige una carpeta sin secretos.

## Lo destacado

### Paleta de comandos

Presiona <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>P</kbd> y escribe. Un solo campo de
búsqueda encuentra comandos, carpetas por ruta, accesos rápidos, favoritos,
ubicaciones y carpetas recientes, así casi no necesitas el mouse.

### Portapapeles de transferencias y panel de Actividad

Copia (<kbd>⌘</kbd> <kbd>C</kbd>) o corta (<kbd>⌘</kbd> <kbd>X</kbd>) archivos
al portapapeles de transferencias y pégalos (<kbd>⌘</kbd> <kbd>V</kbd>) donde
vayas después. Cada tarea larga aparece en el panel de Actividad: copias,
movimientos, eliminaciones, extracción y compresión de archivos, subidas y
descargas. Filtra las tareas por **All**, **Active**, **Done** o **Failed** y
sigue su progreso sin bloquear la ventana.

### Vista general

Mira tu disco de un vistazo: capacidad total, espacio libre, volúmenes
montados, qué ocupa tu carpeta personal y tu Papelera.

### Y más

- Pestañas y un segundo panel para navegar lado a lado
- Vista previa integrada para código, Markdown, CSV, PDF e imágenes
- Atajos de teclado estándar o estilo yazi
- Barra lateral plegable y redimensionable con favoritos, ubicaciones y etiquetas
- Interfaz oscura, pensada para el teclado

<div align="center">

![Lista de archivos de Lite Explorer con el panel de vista previa](assets/preview-files.webp)

</div>

## Instalar en macOS

Elige la [versión para Apple Silicon o Intel](https://github.com/litepodsh/lite-explorer/releases/latest).
Para instalar sin privilegios, abre el DMG y arrastra la app a `~/Applications`.
Para instalar para todos los usuarios, usa el PKG con permisos de administrador.
La app usa un certificado autofirmado. El PKG no está firmado y Apple no ha
notarizado estas descargas.

## Desarrollo

```bash
cd apps/desktop

# Ver las recetas de just disponibles
just

# Instalar dependencias
just install

# Ejecutar el servidor de desarrollo
just dev
```

## Stack

Tauri 2 · SvelteKit · TypeScript

## Origen

Lite Explorer es una extracción de varias herramientas que hice antes:

- Una interfaz para conectarme a **S3** y **SMB**. Proyectos como
  [Nicebucket](https://github.com/nicebucket-org/nicebucket) no guardaban las
  conexiones que hacías, así que había que volver a escribirlas cada vez. Esa
  fue la motivación original para guardar y reutilizar conexiones aquí.
- Un cliente **SFTP**, que se convirtió en la base del explorador de archivos.
- Un par de herramientas internas que uso en el backoffice de mi trabajo.

Así que esto no fue "vibe-coded". Usé IA para copiar código existente de esos
proyectos anteriores hacia este — lo cual, hasta ese momento, quizá se describe
mejor como *vibe-copied*.

La interfaz de usuario se inspira en el **Finder** de macOS y en
[Spacedrive](https://github.com/spacedriveapp/spacedrive).

## Licencia

[MIT](LICENSE) © 2026 Litepod Studio
