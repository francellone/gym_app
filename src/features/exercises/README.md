# `src/features/exercises/` — biblioteca de ejercicios

CRUD del catálogo de ejercicios que el coach usa para armar planes. Incluye `weight_mode` (free / bw / bw_minus / bw_plus), `unilateral`, grupo muscular, descripción, defaults sugeridos. Se complementa con el sistema de tags (`exercise_tags`, `exercise_tag_assignments`).

**Movido a esta ubicación el 21/05/2026** desde `src/pages/coach/ExercisesLibraryPage.jsx`.

## Estructura

```
exercises/
├── README.md
└── pages/
    └── ExercisesLibraryPage.jsx    /coach/exercises — CRUD del catálogo + manejo de tags.
```

Single-page feature. Si crece, conviene partir en `components/` (cards, modales, tag manager) y `pages/` (lista). Hoy no hace falta.

## Quién consume

| Consumidor    | Importa                |
| ------------- | ---------------------- |
| `src/App.jsx` | `ExercisesLibraryPage` |

Otros consumos de la tabla `exercises` ocurren via `supabase` directo desde `features/plans/` (selector dentro de `PlanExerciseRow`, etc.). No hay API wrapper compartido — si emerge la necesidad, va `api.js` acá.

## Persistencia en Supabase

Tres tablas (RLS):

- **`exercises`** (276 filas al 2026-05-20) — catálogo. Coach es dueño del catálogo (no es multi-tenant todavía).
- **`exercise_tags`** (11 filas) — etiquetas (ej: "tren superior", "core", "técnica olímpica").
- **`exercise_tag_assignments`** (194 filas) — many-to-many ejercicio ↔ tag.

## Reglas que NO se rompen

- **No borrar ejercicios con logs/plan_exercises asociados.** Hay FK con `RESTRICT`. La page propone soft-delete (`archived = true`) cuando hay datos dependientes.
- **`default_weight_mode` y `default_unilateral`** se heredan en cascada: log → plan_exercise → exercise. Usar `getEffectiveWeightMode` / `getEffectiveUnilateral` de `@/features/plans/helpers` en lugar de leer el campo directo.

## Imagen por ejercicio (v74, 2026-10-16)

- `exercises.image_path` guarda la RUTA dentro del bucket privado `exercise-images` (`<exercise_id>/<ts>.webp`), nunca una URL (las firmadas vencen).
- Lectura: la política del bucket consulta `exercises` con los permisos de quien pide → la imagen la ve exactamente quien ve el ejercicio. Escritura: solo la dueña del ejercicio.
- `images/`: `exerciseImageUrls.js` (firma en lote + caché, mismo patrón que avatars), `useExerciseImageUrl` (null = sin imagen, undefined = firmando), `ExerciseThumb` (miniatura que se abre a pantalla completa; sin imagen no dibuja nada), `ExerciseImageViewer` (portal), `ExerciseImageField` (campo del formulario; el cambio se aplica al Guardar), `resizeImage.js` (lado mayor 800 px, webp con caída a jpeg), `exerciseImageApi.js`.
- Dónde se ve: catálogo (con hueco punteado "agregar imagen" para la dueña y filtro "Sin imagen"), `ExercisePicker` (armador: fuerza, circuito, aeróbico, evaluaciones) y Entrenar (las 3 run cards).
- Para sumar un lugar: el select tiene que traer `image_path` (los `exercises(*)` ya lo traen) y poner `<ExerciseThumb path={ex.image_path} name=… size=…/>`.
- La fusión (`merge_exercises`) NO traspasa la imagen.

## Bibliotecas compartidas (v84, 2026-12-01)

Reemplaza el modelo v62/v72 "biblioteca base de Anto + pedir acceso".

- Cada coach tilda en `MyLibraryCard` (arriba de Ejercicios) si comparte su biblioteca
  (`profiles.library_shared`) y si acepta sugerencias (`profiles.library_accepts_suggestions`;
  exige compartir, un trigger la apaga al dejar de compartir).
- Leen lo compartido los coaches y las personas sin coach. Lo que crea una persona es siempre
  compartido y se muestra como "Comunidad", sin nombre.
- `shared_libraries()` (RPC) da nombre y estado de las bibliotecas ajenas que veo; `libraries.js`
  tiene los helpers puros (`originOf`, `groupByOrigin`, `matchesOrigin`).
- Biblioteca y `ExercisePicker` filtran por origen; el buscador agrupa (propios, cada coach,
  comunidad). Lo archivado ajeno no se muestra.
- Dejar de compartir no rompe planes ajenos: `my_plan_exercise_ids()` sigue en la policy.
- Diseño y estado de las tres etapas: doc del proyecto `claude/plan-bibliotecas-compartidas.md`.

## Sugerencias de cambio (v85, 2026-12-02)

- Quien ve un ejercicio ajeno (coach o persona sin coach) y cuyo dueño acepta sugerencias
  propone cambios con `SuggestChangeModal` (ícono de lamparita en la biblioteca, o "Sugerir un
  cambio" debajo del buscador del armador). Solo viaja lo que cambió, con un porqué obligatorio;
  volver a sugerir reemplaza la pendiente.
- `SuggestionsPanel` (arriba de Ejercicios): "Para revisar" (dueño: aprobar todo, una parte o
  nada, con conflictos marcados si el campo cambió después) y "Enviadas" (autor: estado y retirar).
- Base: tabla `exercise_suggestions` + RPC `suggest_exercise_change`, `withdraw_exercise_suggestion`,
  `decide_exercise_suggestion`, `my_exercise_suggestions`. `suggestions.js` espeja las claves y la
  normalización de las funciones SQL `exercise_suggestion_*`: si cambia una, cambiar la otra.
- Avisos `exercise_suggestion_received` / `_decided` (solo campana, texto por payload).

## Imagen sugerida (v86, 2026-12-02)

- La imagen sugerida se sube a `exercise-images/suggestions/<autor>/<ejercicio>/<ts>.<ext>`
  (políticas propias: la ven quien la subió y el dueño destinatario; la pueden borrar los dos).
- Al aprobarla, el dueño copia el archivo a `<ejercicio>/<ts>.<ext>` (`copySuggestedImage`) y
  pasa esa ruta en `decide_exercise_suggestion(..., p_image_path)`; la base verifica que exista.
- Limpieza desde el front: al retirar, rechazar o aprobar se borra la sugerida; al aprobar
  también la imagen anterior del ejercicio. Si algo falla a mitad de camino puede quedar un
  archivo huérfano en `suggestions/` (inofensivo, no se muestra en ningún lado).
