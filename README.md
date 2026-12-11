<img src="packaging/ciel-manas-music-icon.png" alt="Icono de CIEL Manas Music" align="right" width="96" height="96" />

# CIEL Manas Music

**Reproductor musical de escritorio para tu biblioteca.** CIEL Manas Music es un fork independiente de Feishin. Se conecta a un servidor musical que ya tengas configurado y ofrece una interfaz propia con el tema Ciel Night y un carrusel de álbumes personalizable.

Proyecto en desarrollo · [Licencia GPL-3.0](LICENSE)

## Qué cambia respecto a Feishin

- **Ciel Night.** Tema inicial con fondos azul nocturno, acentos celestes y un indicador de la sección activa en la barra lateral. La interfaz se inicia en español en un perfil nuevo.
- **Inicio renovado.** «Escucha de nuevo» aparece primero en el orden predeterminado de las secciones de biblioteca y ofrece un acceso para explorar álbumes cuando aún no hay historial. Los enlaces «Ver todo» abren la biblioteca con el orden correspondiente o llevan a las listas de reproducción.
- **Carrusel panorámico.** El álbum destacado tiene controles para reproducirlo, marcarlo como favorito y abrir su ficha. Si hay varios álbumes, puedes cambiar de portada manualmente o dejar que avance cada seis segundos. El avance automático se pausa durante la edición.
- **Navegación y reproducción.** La barra superior reúne búsqueda, paleta de comandos, ajustes y gestión de servidores. La barra de reproducción coloca el favorito junto a la canción y da acceso a la cola y a la pantalla completa.
- **Identidad de escritorio.** CIEL tiene icono, nombre y perfil de datos propios. El perfil de desarrollo también está separado del perfil de uso habitual.

### Personalizar la portada del carrusel

1. En el álbum destacado de **Inicio**, pulsa **Editar**.
2. Pega la URL de una imagen o usa **Elegir imagen** para seleccionar un archivo local de hasta 8 MiB. El diálogo muestra una vista previa.
3. Pulsa **Guardar portada** para aplicarla al álbum. Si activas **Aplicar a todos los slides**, la imagen también se guarda como fondo global.

El carrusel muestra primero la imagen personalizada del álbum, después el fondo global si está configurado y, por último, la carátula que devuelve el servidor. **Restaurar carátula real** elimina la personalización de ese álbum. Si hay un fondo global, el álbum pasa a utilizarlo. Las preferencias se guardan localmente en IndexedDB.

## Funciones heredadas

- Conexión a Navidrome, Jellyfin y servidores con API compatible con OpenSubsonic.
- Biblioteca de canciones, álbumes y artistas, con listas de reproducción.
- Motores de reproducción MPV y web en la aplicación de escritorio.
- Letras sincronizadas y sin sincronizar, edición de listas inteligentes en Navidrome y registro de reproducciones cuando el servidor lo admite.

## Instalación y ejecución desde el código fuente

Necesitas Git, un entorno gráfico para Electron, Node.js y **pnpm 11.5.2**, la versión fijada en [`package.json`](package.json). Esa versión de pnpm requiere **Node.js 22.13 o posterior**. En Linux, la instalación compila dependencias nativas con node-gyp y requiere Python 3, `make` y un compilador de C/C++. Para reproducir música, ten a mano un servidor compatible y tus credenciales. Si eliges el motor MPV, instala también el [ejecutable de MPV](https://mpv.io/installation/).

```sh
git clone --branch ciel-manas-music https://github.com/codelewix/CIEL-Manas-Music.git
cd CIEL-Manas-Music
pnpm install
pnpm run dev
```

En la aplicación, abre **Administrar servidores** desde el menú del perfil, pulsa **Añadir servidor** y selecciona el tipo de servidor. Introduce su URL completa, incluido el protocolo y el puerto si corresponde, y los datos de acceso desde la aplicación. Si usas MPV, indica la ruta del ejecutable en los ajustes de reproducción.

### Comprobaciones y compilación

| Comando          | Qué ejecuta                                                          |
| ---------------- | -------------------------------------------------------------------- |
| `pnpm run lint`  | Comprueba los tipos y ejecuta ESLint y Stylelint.                    |
| `pnpm run build` | Compila la aplicación de escritorio y su interfaz de control remoto. |

## Tecnologías

Electron y Electron Vite para la aplicación de escritorio, React y TypeScript para la interfaz, Mantine y CSS Modules para los componentes y estilos, Zustand para el estado y TanStack Query para las consultas al servidor.

## Capturas

El repositorio conserva [las capturas históricas de Feishin](media/). Queda pendiente incorporar capturas propias de CIEL Manas Music.

## Contribuciones

El desarrollo de CIEL se realiza en la rama `ciel-manas-music`. Para informar de un problema o proponer un cambio, usa el [registro de incidencias del fork](https://github.com/codelewix/CIEL-Manas-Music/issues). Incluye los pasos para reproducir el problema, el tipo de servidor y el motor de reproducción, si son relevantes. Omite credenciales y datos privados de registros y capturas.

## Agradecimientos y licencia

Gracias a **Jeff Vli** y a quienes contribuyeron a **Feishin**, el proyecto en el que se basa CIEL Manas Music. Feishin nació como una reescritura de Sonixd. Las modificaciones de CIEL comenzaron en 2026. [Feishin](https://github.com/jeffvli/feishin) · [Jeff Vli](https://github.com/jeffvli) · [Sonixd](https://github.com/jeffvli/sonixd)

CIEL Manas Music conserva la **GNU General Public License v3.0 (GPL-3.0)** del proyecto original. Al redistribuir el programa, conserva los avisos de copyright y licencia y entrega una copia de la GPL. Si distribuyes una versión modificada, indica que la modificaste y la fecha pertinente. Si distribuyes binarios, proporciona el código fuente correspondiente conforme a los términos de la licencia. [Texto completo de la licencia](LICENSE)
