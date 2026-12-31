import Link from "@/components/enlace";
import { conNombresDePersonas } from "@/lib/people-display";
import { notFound } from "next/navigation";
import { BulkRecordTable } from "@/components/bulk-record-table";
import { GroupedRecordList } from "@/components/grouped-record-list";
import { agruparPorOpcion, campoDeMios } from "@/lib/list-groups";
import { OperationalCalendar } from "@/components/operational-calendar";
import { OperationalKanban } from "@/components/operational-kanban";
import { Pagination } from "@/components/pagination";
import { RecordFilters } from "@/components/record-filters";
import { RecordTable } from "@/components/record-table";
import { canAccessRelationshipOptions, hasPermission, hasViewAccess, requireViewAccess } from "@/lib/auth";
import { recordAccessForUser, type RecordAccessContext } from "@/lib/record-access";
import type { RuntimeUser } from "@/lib/auth-types";
import { recordsForClient } from "@/lib/presentation";
import {
  aggregateRecords,
  breakdownRecords,
  calendarRecords,
  countFilteredRecords,
  listRecords,
  relationshipOptions,
} from "@/lib/repository";
import { entityForSpace, getEntity, getView, type DashboardWidgetSpec, type EntitySpec, type ViewSpec, runtimeSpec } from "@/lib/spec";
import { firstParam, parseListQuery, type RawSearchParams } from "@/lib/view-query";
import { agruparVistas, grupoDeVista } from "@/lib/view-groups";

export const dynamic = "force-dynamic";

/** La entidad de la vista, sin lo que es propio de otro espacio. */
function entidadDeAca(clave: string | undefined, espacio: string) {
  const entity = getEntity(clave ?? "");
  return entity ? entityForSpace(entity, espacio) : null;
}

function visibleFields(entity: EntitySpec, view: ViewSpec, maximum = 6) {
  const requested = view.fields?.length ? view.fields : entity.fields.map((field) => field.key);
  const keys = [entity.title_field, ...requested.filter((key) => key !== entity.title_field)].slice(0, maximum);
  return keys.map((key) => entity.fields.find((field) => field.key === key)).filter((field) => field !== undefined);
}

async function TableView({ view, espacio, query, canRead, canUpdate, user, access }: { view: ViewSpec; espacio: string; query: RawSearchParams; canRead: boolean; canUpdate: boolean; user: RuntimeUser; access: RecordAccessContext }) {
  const entity = entidadDeAca(view.entity, espacio);
  if (!entity) notFound();
  const fields = visibleFields(entity, view);
  const parsed = parseListQuery(entity, query, view);
  let [records, total] = await Promise.all([
    listRecords(entity.key, { ...parsed, access }),
    countFilteredRecords(entity.key, { ...parsed, access }),
  ]);
  const page = Math.min(parsed.page, Math.max(1, Math.ceil(total / parsed.pageSize)));
  if (page !== parsed.page) records = await listRecords(entity.key, { ...parsed, access, offset: (page - 1) * parsed.pageSize });
  records = await conNombresDePersonas(entity, records);
  const filterOptions = canAccessRelationshipOptions(user, entity)
    ? await relationshipOptions(entity, access)
    : undefined;
  const bulkFields = (view.bulk_edit_fields ?? [])
    .map((key) => entity.fields.find((field) => field.key === key))
    .filter((field) => field !== undefined);
  return (
    <>
      <RecordFilters entity={entity} fields={fields} query={parsed} relationshipOptions={filterOptions} resetHref={`/views/${view.key}`} />
      {canUpdate && bulkFields.length ? (
        <BulkRecordTable bulkFields={bulkFields} canRead={canRead} entity={entity} fields={fields} locale={runtimeSpec.app.locale} records={recordsForClient(records)} viewKey={view.key} />
      ) : <RecordTable canRead={canRead} entity={entity} fields={fields} locale={runtimeSpec.app.locale} records={records} />}
      <Pagination baseHref={`/views/${view.key}`} page={page} pageSize={parsed.pageSize} query={query} total={total} />
    </>
  );
}

/** Hasta cuántos registros muestra una lista agrupada: lo mismo que el tablero. */
const LIMITE_DE_LISTA = 500;

/**
 * Una tabla con `group_by`: la lista agrupada por estado, densa, con los campos editables
 * de la vista cambiándose en la fila. Respeta la búsqueda, los filtros y el orden de la
 * tabla; no pagina, porque partir un grupo entre páginas lo vuelve ilegible.
 */
async function GroupedListView({ view, espacio, query, canRead, canUpdate, user, access }: { view: ViewSpec; espacio: string; query: RawSearchParams; canRead: boolean; canUpdate: boolean; user: RuntimeUser; access: RecordAccessContext }) {
  const entity = entidadDeAca(view.entity, espacio);
  if (!entity) notFound();
  const groupField = entity.fields.find((field) => field.key === view.group_by && field.type === "enum");
  if (!groupField) notFound();
  const fields = visibleFields(entity, view, 8);
  const titleField = entity.fields.find((field) => field.key === entity.title_field);
  const parsed = parseListQuery(entity, query, view);
  const records = await conNombresDePersonas(
    entity,
    await listRecords(entity.key, { ...parsed, access, limit: LIMITE_DE_LISTA, offset: 0 }),
  );
  const groups = agruparPorOpcion(recordsForClient(records), groupField);
  const filterOptions = canAccessRelationshipOptions(user, entity)
    ? await relationshipOptions(entity, access)
    : undefined;
  // «Míos»: el campo de persona de la vista igual a quien mira. Es un filtro más, así que se
  // combina con la búsqueda y los demás filtros y se puede compartir como enlace.
  const campoMio = campoDeMios(entity, view.fields);
  const filtroMio = campoMio ? `f_${campoMio}` : null;
  const soloMios = Boolean(filtroMio && firstParam(query[filtroMio]) === user.id);
  const base = `/views/${view.key}`;
  return (
    <>
      <RecordFilters entity={entity} fields={fields} query={parsed} relationshipOptions={filterOptions} resetHref={base} />
      {filtroMio && (
        <nav aria-label="Qué registros ver" className="view-switch list-scope">
          <Link aria-current={!soloMios ? "page" : undefined} className={!soloMios ? "active" : undefined} href={base}>Todos</Link>
          <Link aria-current={soloMios ? "page" : undefined} className={soloMios ? "active" : undefined} href={`${base}?${filtroMio}=${encodeURIComponent(user.id)}`}>Míos</Link>
        </nav>
      )}
      <GroupedRecordList
        canRead={canRead}
        canUpdate={canUpdate}
        editableFields={view.bulk_edit_fields ?? []}
        entityKey={entity.key}
        fields={fields.filter((field) => field.key !== entity.title_field && field.key !== groupField.key)}
        groupField={groupField}
        groups={groups}
        locale={runtimeSpec.app.locale}
        titleField={titleField}
        viewKey={view.key}
      />
      {records.length >= LIMITE_DE_LISTA && (
        <p className="operation-hint">Se muestran los primeros {LIMITE_DE_LISTA}. Usá la búsqueda o los filtros para acotar.</p>
      )}
    </>
  );
}

async function KanbanView({ view, espacio, canRead, canUpdate, access }: { view: ViewSpec; espacio: string; canRead: boolean; canUpdate: boolean; access: RecordAccessContext }) {
  const entity = entidadDeAca(view.entity, espacio);
  if (!entity) notFound();
  const groupField = entity.fields.find((field) => field.key === view.group_by && field.type === "enum");
  if (!groupField) notFound();
  const records = await conNombresDePersonas(
    entity,
    await listRecords(entity.key, { sort: view.default_sort?.field, direction: view.default_sort?.direction, limit: 500, access }),
  );
  const cardFields = visibleFields(entity, view, 4).filter((field) => field.key !== entity.title_field && field.key !== groupField.key);
  const titleField = entity.fields.find((field) => field.key === entity.title_field);
  const grouped = new Map<string, Array<Record<string, unknown>>>((groupField.options ?? []).map((option) => [option.key, []]));
  const ungrouped: Array<Record<string, unknown>> = [];
  for (const record of records) {
    const key = String(record[groupField.key] ?? "");
    const column = grouped.get(key);
    if (column) column.push(record);
    else ungrouped.push(record);
  }
  const columns = [...(groupField.options ?? []).map((option) => ({ ...option, records: grouped.get(option.key) ?? [] }))];
  if (ungrouped.length) columns.push({ key: "__empty", label: "Sin estado", records: ungrouped });
  return <OperationalKanban
    canMove={Boolean(view.allow_move && canUpdate)}
    canRead={canRead}
    cardFields={cardFields}
    entityKey={entity.key}
    groupField={groupField}
    initialColumns={columns.map((column) => ({ ...column, records: recordsForClient(column.records) }))}
    locale={runtimeSpec.app.locale}
    moveOptions={groupField.options ?? []}
    titleField={titleField}
    viewKey={view.key}
  />;
}

/** Cómo se nombra cada tipo de vista para quien la usa: el tipo interno no le dice nada. */
const TIPOS_DE_VISTA: Record<string, string> = {
  table: "Lista",
  kanban: "Por estado",
  calendar: "Calendario",
  dashboard: "Resumen",
};

function timezoneDateParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day) };
}

function recordDateKey(value: unknown, timezone: string) {
  if (value instanceof Date) {
    const parts = timezoneDateParts(value, timezone);
    return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  }
  const text = String(value ?? "");
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.valueOf())) return "";
  return recordDateKey(parsed, timezone);
}

function requestedMonth(raw: string | undefined, timezone: string) {
  if (raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    const [year, month] = raw.split("-").map(Number);
    return { year, month };
  }
  const current = timezoneDateParts(new Date(), timezone);
  return { year: current.year, month: current.month };
}

function monthKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

async function CalendarView({ view, espacio, month, canRead, canUpdate, access }: { view: ViewSpec; espacio: string; month?: string; canRead: boolean; canUpdate: boolean; access: RecordAccessContext }) {
  const entity = entidadDeAca(view.entity, espacio);
  const dateFieldKey = view.date_field;
  if (!entity || !dateFieldKey) notFound();
  const timezone = runtimeSpec.app.timezone ?? "UTC";
  const selected = requestedMonth(month, timezone);
  const start = `${monthKey(selected.year, selected.month)}-01`;
  const nextDate = new Date(Date.UTC(selected.year, selected.month, 1));
  const end = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const records = await calendarRecords(entity.key, dateFieldKey, start, end, timezone, access);
  const firstDate = new Date(Date.UTC(selected.year, selected.month - 1, 1));
  const days = new Date(Date.UTC(selected.year, selected.month, 0)).getUTCDate();
  const leading = (firstDate.getUTCDay() + 6) % 7;
  const cells = [...Array.from({ length: leading }, () => null), ...Array.from({ length: days }, (_, index) => index + 1)];
  while (cells.length % 7) cells.push(null);
  const previousDate = new Date(Date.UTC(selected.year, selected.month - 2, 1));
  const label = new Intl.DateTimeFormat(runtimeSpec.app.locale ?? "es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(firstDate);
  return (
    <>
      <div className="calendar-toolbar">
        {/* Sin prefetch: el mes se trae al entrar. Con prefetch, el navegador se
            queda con la copia que pidió antes y muestra un mes desactualizado. */}
        <Link className="button secondary" href={`/views/${view.key}?month=${monthKey(previousDate.getUTCFullYear(), previousDate.getUTCMonth() + 1)}`} prefetch={false}>← Anterior</Link>
        <h2>{label}</h2>
        <Link className="button secondary" href={`/views/${view.key}?month=${monthKey(nextDate.getUTCFullYear(), nextDate.getUTCMonth() + 1)}`} prefetch={false}>Siguiente →</Link>
      </div>
      <OperationalCalendar
        canReschedule={Boolean(view.allow_reschedule && canUpdate)}
        cells={cells.map((day, index) => ({ day, key: day ? `${monthKey(selected.year, selected.month)}-${String(day).padStart(2, "0")}` : `empty-${index}` }))}
        initialEvents={records.map((record) => ({
          id: String(record.id),
          title: String(record[entity.title_field] ?? "—"),
          dateKey: recordDateKey(record[dateFieldKey], timezone),
          href: canRead ? `/records/${entity.key}/${record.id}` : undefined,
        }))}
        // El calendario guarda sus eventos en estado para poder moverlos sin recargar, y
        // `useState(initialEvents)` sólo lee esa prop cuando el componente se monta. Sin una
        // `key` que cambie con el mes, React reutiliza la misma instancia al navegar y sigue
        // mostrando los eventos del mes anterior hasta que alguien recarga a mano.
        key={`${view.key}-${monthKey(selected.year, selected.month)}`}
        viewKey={view.key}
      />
    </>
  );
}

type WidgetResult =
  | { widget: DashboardWidgetSpec; kind: "metric"; value: number }
  | { widget: DashboardWidgetSpec; kind: "breakdown"; rows: Array<{ key: string | boolean | null; count: string }> }
  | { widget: DashboardWidgetSpec; kind: "recent"; records: Array<Record<string, unknown>> };

async function resolveWidget(widget: DashboardWidgetSpec, access: RecordAccessContext, espacio: string): Promise<WidgetResult> {
  // Los números del tablero también se recortan: una métrica que cuenta lo que la
  // persona no puede abrir revela exactamente lo que el alcance intenta reservar.
  if (widget.type === "metric") {
    return { widget, kind: "metric", value: await aggregateRecords(widget.entity, widget.aggregate ?? "count", widget.field, access) };
  }
  if (widget.type === "breakdown") {
    return { widget, kind: "breakdown", rows: await breakdownRecords(widget.entity, widget.group_by ?? "", access) };
  }
  const recentEntity = entidadDeAca(widget.entity, espacio);
  const recent = await listRecords(widget.entity, { limit: widget.limit ?? 5, access });
  return { widget, kind: "recent", records: recentEntity ? await conNombresDePersonas(recentEntity, recent) : recent };
}

async function DashboardView({ view, espacio, userRole, access }: { view: ViewSpec; espacio: string; userRole: string; access: RecordAccessContext }) {
  const results = await Promise.all((view.widgets ?? []).map((widget) => resolveWidget(widget, access, espacio)));
  return (
    <div className="dashboard-grid">
      {results.map((result) => {
        const entity = entidadDeAca(result.widget.entity, espacio);
        if (!entity) return null;
        if (result.kind === "metric") {
          return (
            <article className="dashboard-widget metric-widget" key={result.widget.key}>
              <div className="card-label">{result.widget.label}</div>
              <div className="metric">{new Intl.NumberFormat(runtimeSpec.app.locale).format(result.value)}</div>
              <div className="table-secondary">{entity.label_plural}</div>
            </article>
          );
        }
        if (result.kind === "breakdown") {
          const groupField = entity.fields.find((field) => field.key === result.widget.group_by);
          if (!groupField) return null;
          const labels = Object.fromEntries((groupField?.options ?? []).map((option) => [option.key, option.label]));
          const maximum = Math.max(1, ...result.rows.map((row) => Number(row.count)));
          return (
            <article className="dashboard-widget breakdown-widget" key={result.widget.key}>
              <h2>{result.widget.label}</h2>
              <div className="breakdown-list">
                {result.rows.map((row) => {
                  const key = String(row.key ?? "Sin valor");
                  const count = Number(row.count);
                  return (
                    <div className="breakdown-row" key={key}>
                      <div className="breakdown-label"><span>{labels[key] ?? (key === "true" ? "Sí" : key === "false" ? "No" : key)}</span><strong>{count}</strong></div>
                      <div className="breakdown-track"><span style={{ width: `${Math.max(4, count / maximum * 100)}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        }
        const fields = (result.widget.fields ?? []).map((key) => entity.fields.find((field) => field.key === key)).filter((field) => field !== undefined);
        const canRead = entity.permissions[userRole]?.includes("read") ?? false;
        return (
          <article className="dashboard-widget recent-widget" key={result.widget.key}>
            <div className="section-heading"><h2>{result.widget.label}</h2><Link className="record-link" href={`/records/${entity.key}`}>Ver todos →</Link></div>
            <RecordTable canRead={canRead} entity={entity} fields={fields} locale={runtimeSpec.app.locale} records={result.records} />
          </article>
        );
      })}
    </div>
  );
}

export default async function NamedViewPage({
  params,
  searchParams,
}: {
  params: Promise<{ view: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const [{ view: viewKey }, query] = await Promise.all([params, searchParams]);
  const view = getView(viewKey);
  if (!view || !["table", "kanban", "calendar", "dashboard"].includes(view.type)) notFound();
  const user = await requireViewAccess(view.key);
  const access = recordAccessForUser(user);
  const entity = entidadDeAca(view.entity, user.spaceSlug);
  const canRead = entity ? hasPermission(user, entity.key, "read") : false;
  const canUpdate = entity ? hasPermission(user, entity.key, "update") : false;
  const canCreate = entity ? hasPermission(user, entity.key, "create") : false;
  // Las otras formas de ver la misma entidad, como pestañas: el menú tiene una sola entrada
  // por entidad, y acá se elige si se ve como lista, agenda o tablero.
  const visibles = runtimeSpec.views
    .filter((candidata) => candidata.navigation && ["table", "kanban", "calendar", "dashboard"].includes(candidata.type))
    .filter((candidata) => hasViewAccess(user, candidata));
  const grupo = entity ? grupoDeVista(agruparVistas(visibles, (clave) => getEntity(clave)?.label_plural), view.key) : null;
  const pestanas = grupo && grupo.vistas.length > 1 ? grupo.vistas : null;
  const tieneLista = Boolean(grupo?.vistas.some((vista) => vista.type === "table"));

  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">{entity && !pestanas ? `${entity.label_plural} · ${TIPOS_DE_VISTA[view.type] ?? view.type}` : TIPOS_DE_VISTA[view.type] ?? view.type}</p>
          <h1>{pestanas && grupo ? grupo.label : view.label}</h1>
          <p className="subtitle">{view.description ?? entity?.description ?? "Un resumen de lo que está pasando."}</p>
        </div>
        {/* Desde 2.1.0 el menú lleva a la vista y no al listado base: el alta tiene que estar
            acá, o quien tiene permiso de crear no encuentra cómo (2.5.7). */}
        {entity && (canCreate || !tieneLista) && (
          <div className="header-actions">
            {!tieneLista && <Link className="button secondary" href={`/records/${entity.key}`}>Abrir listado base</Link>}
            {canCreate && <Link className="button secondary" href={`/records/${entity.key}/import`}>Importar</Link>}
            {canCreate && <Link className="button" href={`/records/${entity.key}/new`}>Nuevo {entity.label.toLowerCase()}</Link>}
          </div>
        )}
      </div>
      {pestanas && (
        <nav aria-label={`Cómo ver ${grupo!.label.toLowerCase()}`} className="view-switch view-tabs">
          {pestanas.map((pestana) => (
            <Link
              aria-current={pestana.key === view.key ? "page" : undefined}
              className={pestana.key === view.key ? "active" : undefined}
              href={pestana.href}
              key={pestana.key}
            >
              {pestana.label}
            </Link>
          ))}
        </nav>
      )}
      {view.type === "table" && !view.group_by && <TableView espacio={user.spaceSlug} access={access} canRead={canRead} canUpdate={canUpdate} query={query} user={user} view={view} />}
      {view.type === "table" && view.group_by && <GroupedListView espacio={user.spaceSlug} access={access} canRead={canRead} canUpdate={canUpdate} query={query} user={user} view={view} />}
      {view.type === "kanban" && <KanbanView espacio={user.spaceSlug} access={access} canRead={canRead} canUpdate={canUpdate} view={view} />}
      {view.type === "calendar" && <CalendarView espacio={user.spaceSlug} access={access} canRead={canRead} canUpdate={canUpdate} month={firstParam(query.month)} view={view} />}
      {view.type === "dashboard" && <DashboardView espacio={user.spaceSlug} access={access} userRole={user.roleKey} view={view} />}
    </>
  );
}
