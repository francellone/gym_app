-- v91b — Pasar al casillero nuevo las pausas entre rondas que ya estaban
-- escritas en las notas de los circuitos (requiere v91).
--
-- Pedido de Franco (2026-12-10): pasarlas cuando se puedan leer, para que
-- quede trazable. Se leyeron a mano las notas de los 86 circuitos de la base
-- (2026-12-10). Entran SOLO los que dicen sin ambigüedad cuánto se pausa al
-- terminar la vuelta. Cada fila de abajo lleva el fragmento del texto del que
-- sale el dato, y el UPDATE exige que ese fragmento siga en las notas: si la
-- coach editó el bloque mientras tanto, no se toca.
--
-- Qué NO se toca:
--   * Las notas: quedan como están (la coach decide si las limpia).
--   * Bloques que ya tengan pausa cargada (circuit_round_rest_seconds NOT NULL).
--   * Rondas ya cargadas; y "x 3-4 vueltas" no se pasa (no es un número).
--   * "COMPLEX KB 5 SERIES 1 min pausa x 2 vueltas" (6 bloques): no se sabe si
--     el minuto va entre series o entre vueltas. Queda para que lo vea la coach.
--   * Tabatas "20 seg trabajo x 10 descanso": ese descanso es entre ejercicios
--     (ya está en circuit_rest_seconds), no entre rondas.
--   * "la rapidez y pausa la manejas vos": no hay número.
--
-- Silencia el aviso "plan actualizado" (no le cambia nada a la persona que
-- no estuviera ya en el texto).

DO $$
DECLARE
  v_rows int;
  v_expected int := 9;
BEGIN
  PERFORM set_config('app.bulk_maintenance', 'on', true);

  WITH src(id, round_rest_seconds, rounds, fragment) AS (
    VALUES
      -- Libre "CIRCUITO" (plantilla y clon): "7 EJERCICIOS Y PAUSA DE 1 MIN ... X 3-4 VUELTAS"
      ('04fcee19-325c-415f-a6e6-e1cd791deb4e'::uuid, 60, NULL::int, 'PAUSA DE 1 MIN'),
      ('56baa6fe-7b17-4046-b16c-e5fda4fc791b'::uuid, 60, NULL::int, 'PAUSA DE 1 MIN'),
      -- Libre "CIRCUITO": "vas a hacer la vuelta entera descansar 1 min y volves a empezar x 3"
      ('6b0d6849-a817-4748-84d8-db2f9d89587b'::uuid, 60, 3, 'vuelta entera descansar 1 min y volves a empezar x 3'),
      ('acdf284e-c9ca-43aa-a3d6-1c7236e1c18c'::uuid, 60, 3, 'vuelta entera descansar 1 min y volves a empezar x 3'),
      -- Libre "circuito": "una vez que terminas el ultimo ejercicio pausas 1 min. son 4 vueltas"
      ('985da1d1-3f8e-4f1c-84ae-9401596ff0ed'::uuid, 60, 4, 'pausas 1 min. son 4 vueltas'),
      ('d8790c5e-ff05-44b7-a88e-aa906a665903'::uuid, 60, 4, 'pausas 1 min. son 4 vueltas'),
      -- Libre "circuito": "una vez llegado al ultimo ejercicio pausa de 1 min y repito 4 VECES"
      ('486a371c-6f0a-4725-bece-5ec195588ab9'::uuid, 60, 4, 'pausa de 1 min y repito 4 VECES'),
      ('51ecc67c-e5f4-4b3b-bd73-f55a00f84efb'::uuid, 60, 4, 'pausa de 1 min y repito 4 VECES'),
      -- Sin tipo (HIIT viejo): "30 seg de trabajo x 30 seg de pausa x 4 vueltas, sin pausa entre vueltas"
      ('984e49b4-e902-4458-b62e-c1b3f3b540a8'::uuid, 0, NULL::int, 'sin pausa entre vueltas')
  )
  UPDATE public.plan_blocks pb
     SET circuit_round_rest_seconds = src.round_rest_seconds,
         circuit_round_rest_unit    = 'min',
         circuit_rounds             = COALESCE(pb.circuit_rounds, src.rounds)
    FROM src
   WHERE pb.id = src.id
     AND pb.block_type = 'circuit'
     AND pb.circuit_round_rest_seconds IS NULL
     AND pb.notes ILIKE '%' || src.fragment || '%';

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RAISE NOTICE 'v91b: % de % bloques actualizados', v_rows, v_expected;
END $$;
