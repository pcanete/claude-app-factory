#!/usr/bin/env python3
"""Unit tests for AppSpec validation and deterministic compilation."""

from __future__ import annotations

import copy
import re
import json
import tempfile
import unittest
from pathlib import Path

from scaffold_app import (
    SpecError,
    compile_permissions,
    compile_report,
    compile_sql,
    declared_capabilities,
    scaffold,
    validate_spec,
)


EXAMPLE = Path(__file__).resolve().parent.parent / "references" / "example-maintenance.app-spec.json"


class ScaffoldTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.spec = json.loads(EXAMPLE.read_text(encoding="utf-8"))

    def test_example_is_valid(self) -> None:
        self.assertEqual(validate_spec(self.spec), [])

    def test_searchable_long_text_has_no_index(self) -> None:
        # Un btree sobre un texto largo hace que la base rechace la nota al guardarla.
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["fields"].extend(
            [
                {"key": "nota_larga", "label": "Nota", "type": "long_text", "searchable": True},
                {"key": "nota_corta", "label": "Corta", "type": "text", "searchable": True},
            ]
        )
        self.assertEqual(validate_spec(spec), [])
        sql = compile_sql(spec)
        entity = spec["entities"][0]["key"]
        self.assertNotIn(f'"ix_{entity}_nota_larga"', sql)
        self.assertIn(f'"ix_{entity}_nota_corta"', sql)

    def test_duplicate_field_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["fields"].append(copy.deepcopy(spec["entities"][0]["fields"][0]))
        errors = validate_spec(spec)
        self.assertTrue(any("Duplicate field key" in error for error in errors))

    def test_unknown_relationship_target_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][2]["relationships"][0]["target"] = "missing_entity"
        errors = validate_spec(spec)
        self.assertTrue(any("targets unknown entity" in error for error in errors))

    def test_many_to_many_is_explicitly_reserved(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["relationships"][0]["type"] = "many_to_many"
        errors = validate_spec(spec)
        self.assertTrue(any("reserved and not compiled" in error for error in errors))

    def test_spaces_limit_fields_and_options(self) -> None:
        def errores(**cambios: object) -> str:
            spec = copy.deepcopy(self.spec)
            campo = {"key": "propio", "label": "Propio", "type": "enum", "options": [
                {"key": "a", "label": "A", "spaces": ["uno"]}, {"key": "otro", "label": "Otro"}]}
            campo.update(cambios)
            spec["entities"][0]["fields"].append(campo)
            return "\n".join(validate_spec(spec))

        self.assertEqual(errores(), "")
        self.assertEqual(errores(spaces=["uno", "dos-tres"]), "")
        self.assertIn("lowercase", errores(spaces=["Uno"]))
        self.assertIn("non-empty array", errores(spaces=[]))
        self.assertIn("cannot be required", errores(spaces=["uno"], required=True))
        self.assertIn("default cannot be", errores(default="a"))
        self.assertIn("for every space", errores(required=True, options=[{"key": "a", "label": "A", "spaces": ["uno"]}]))

    def test_invalid_enum_default_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["fields"][3]["default"] = "unknown"
        errors = validate_spec(spec)
        self.assertTrue(any("default must reference an enum option" in error for error in errors))

    def test_required_relationship_cannot_set_null(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][2]["relationships"][0]["on_delete"] = "set_null"
        errors = validate_spec(spec)
        self.assertTrue(any("required relationships cannot use set_null" in error for error in errors))

    def test_freeform_rule_expression_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["rules"][0]["if"] = "status == 'completed'"
        errors = validate_spec(spec)
        self.assertTrue(any("must be a condition object" in error for error in errors))

    def test_rule_unknown_field_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["rules"][0]["if"]["all"][0]["field"] = "missing_field"
        errors = validate_spec(spec)
        self.assertTrue(any("references unknown field 'missing_field'" in error for error in errors))

    def test_before_delete_rule_cannot_set_values(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["rules"][0]["when"]["event"] = "before_delete"
        spec["rules"][0]["then"] = [{"action": "set", "field": "status", "value": "pending"}]
        errors = validate_spec(spec)
        self.assertTrue(any("before_delete rules may only block" in error for error in errors))

    def test_attachment_limits_are_bounded(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][2]["attachments"]["max_size_mb"] = 25
        errors = validate_spec(spec)
        self.assertTrue(any("max_size_mb must be an integer between 1 and 4" in error for error in errors))

    def test_kanban_group_must_be_enum(self) -> None:
        spec = copy.deepcopy(self.spec)
        board = next(view for view in spec["views"] if view["type"] == "kanban")
        board["group_by"] = "scheduled_for"
        errors = validate_spec(spec)
        self.assertTrue(any("group_by must reference an enum field" in error for error in errors))

    def test_theme_colors_must_be_hex(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["app"]["theme"] = {"primary": "red; } body { display: none", "surface": "#12"}
        errors = validate_spec(spec)
        self.assertIn("app.theme.primary must be a hex color like #5B5BD6.", errors)
        self.assertIn("app.theme.surface must be a hex color like #5B5BD6.", errors)

    def test_valid_theme_colors_pass(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["app"]["theme"] = {"primary": "#5B5BD6", "surface": "#111"}
        self.assertEqual(validate_spec(spec), [])

    def test_icons_must_exist_in_the_platform_set(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["icon"] = "unicornio"
        spec["views"][0]["icon"] = 7
        errors = validate_spec(spec)
        self.assertTrue(any(error.startswith("entities[0].icon must be one of:") for error in errors), errors)
        self.assertTrue(any(error.startswith("views[0].icon must be one of:") for error in errors), errors)

    def test_known_icons_are_valid(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["icon"] = "check-square"
        spec["views"][0]["icon"] = "chart"
        self.assertEqual(validate_spec(spec), [])

    def test_icon_set_only_draws_strokes(self) -> None:
        # El dibujo se inserta como marcado: sólo formas, nada que ejecute ni cargue algo.
        icons = json.loads((Path(__file__).resolve().parent.parent / "assets" / "runtime-nextjs" / "src" / "lib" / "icons.json").read_text(encoding="utf-8"))
        self.assertIn("circle", icons)
        for name, markup in icons.items():
            self.assertRegex(name, r"^[a-z][a-z-]*$")
            tags = set(re.findall(r"<\s*/?\s*([a-zA-Z]+)", markup))
            self.assertTrue(tags, f"{name}: no dibuja ninguna forma")
            self.assertTrue(tags <= {"path", "circle", "rect", "line", "polyline", "ellipse"}, f"{name}: {tags}")
            self.assertNotRegex(markup.lower(), r"on[a-z]+=|javascript:|href|<script", name)

    def test_table_group_must_be_enum(self) -> None:
        spec = copy.deepcopy(self.spec)
        table = next(view for view in spec["views"] if view["type"] == "table")
        table["group_by"] = "scheduled_for"
        errors = validate_spec(spec)
        self.assertTrue(any(error.endswith("group_by must reference an enum field on the view entity.") for error in errors))

    def test_table_grouped_by_enum_is_valid(self) -> None:
        spec = copy.deepcopy(self.spec)
        table = next(view for view in spec["views"] if view["type"] == "table")
        entity = next(entity for entity in spec["entities"] if entity["key"] == table["entity"])
        table["group_by"] = next(field["key"] for field in entity["fields"] if field["type"] == "enum")
        self.assertEqual(validate_spec(spec), [])

    def test_bulk_edit_fields_are_bounded_to_safe_types(self) -> None:
        spec = copy.deepcopy(self.spec)
        table = next(view for view in spec["views"] if view["type"] == "table")
        table["bulk_edit_fields"] = ["name"]
        errors = validate_spec(spec)
        self.assertTrue(any("must reference enum or boolean fields" in error for error in errors))

    def test_bulk_edit_fields_reject_non_identifiers(self) -> None:
        spec = copy.deepcopy(self.spec)
        table = next(view for view in spec["views"] if view["type"] == "table")
        table["bulk_edit_fields"] = [{"field": "status"}]
        errors = validate_spec(spec)
        self.assertTrue(any("entries must be field identifiers" in error for error in errors))

    def test_unknown_view_property_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["views"][0]["execute_sql"] = "SELECT 1"
        errors = validate_spec(spec)
        self.assertTrue(any("Unknown property at views[0]: execute_sql" in error for error in errors))

    def test_view_description_is_bounded_text(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["views"][0]["description"] = "Para qué sirve esta vista."
        self.assertEqual(validate_spec(spec), [])
        spec["views"][0]["description"] = "x" * 301
        self.assertTrue(any("description must be a string" in error for error in validate_spec(spec)))
        spec["views"][0]["description"] = 42
        self.assertTrue(any("description must be a string" in error for error in validate_spec(spec)))

    def test_operational_flags_are_type_specific(self) -> None:
        spec = copy.deepcopy(self.spec)
        table = next(view for view in spec["views"] if view["type"] == "table")
        table["allow_move"] = True
        errors = validate_spec(spec)
        self.assertTrue(any("allow_move is only valid for kanban" in error for error in errors))

    def test_operational_flags_must_be_boolean(self) -> None:
        spec = copy.deepcopy(self.spec)
        board = next(view for view in spec["views"] if view["type"] == "kanban")
        board["allow_move"] = "yes"
        calendar = next(view for view in spec["views"] if view["type"] == "calendar")
        calendar["allow_reschedule"] = 1
        errors = validate_spec(spec)
        self.assertTrue(any("allow_move must be a boolean" in error for error in errors))
        self.assertTrue(any("allow_reschedule must be a boolean" in error for error in errors))

    def test_dashboard_sum_requires_numeric_field(self) -> None:
        spec = copy.deepcopy(self.spec)
        dashboard = next(view for view in spec["views"] if view["type"] == "dashboard")
        dashboard["widgets"][0].update({"aggregate": "sum", "field": "summary"})
        errors = validate_spec(spec)
        self.assertTrue(any("field must reference a numeric field for sum" in error for error in errors))

    def test_generated_foreign_key_collision_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][2]["fields"].append(
            {"key": "equipment_id", "label": "Colisión", "type": "text"}
        )
        errors = validate_spec(spec)
        self.assertTrue(any("collides with the generated foreign key" in error for error in errors))

    def test_sql_contains_real_tables_and_foreign_keys(self) -> None:
        sql = compile_sql(self.spec)
        self.assertIn('CREATE TABLE "equipment"', sql)
        self.assertIn('CREATE TABLE "work_order"', sql)
        self.assertIn('FOREIGN KEY ("equipment_id")', sql)
        self.assertIn('REFERENCES "equipment"(id)', sql)
        self.assertIn("EXECUTE FUNCTION app_set_updated_at()", sql)
        self.assertIn("app_audit_log_created_at_idx", sql)
        self.assertIn("CREATE TABLE IF NOT EXISTS app_import_batch", sql)
        self.assertIn("app_import_batch_expiry_idx", sql)
        self.assertIn("CREATE TABLE IF NOT EXISTS app_attachment", sql)
        self.assertIn("app_attachment_record_idx", sql)
        self.assertIn("octet_length(content) = size_bytes", sql)

    def test_report_describes_native_views_and_attachments(self) -> None:
        report = compile_report(self.spec)
        self.assertIn("Named table, kanban, calendar, and dashboard views", report)
        self.assertIn("stored transactionally in PostgreSQL", report)
        self.assertIn("opt-in bulk, kanban, and calendar mutations", report)

    def test_report_describes_server_authorization(self) -> None:
        report = compile_report(self.spec)
        self.assertIn("permission matrix is enforced server-side", report)
        self.assertIn("User administration assigns versioned AppSpec roles", report)
        self.assertIn("Clerk proves identity", report)
        self.assertIn("Production fails closed", report)
        self.assertIn("audit event in the same database transaction", report)
        self.assertIn("CSV/XLSX imports are size-limited", report)
        self.assertIn("Generic imports create new records only", report)
        self.assertIn("validated expression tree", report)
        self.assertIn("key/value primitive", report)
        self.assertIn("bundled assistant is read-only", report)

    def test_scaffold_refuses_non_empty_output(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "project"
            output.mkdir()
            (output / "owned-by-user.txt").write_text("preserve", encoding="utf-8")
            with self.assertRaises(SpecError):
                scaffold(self.spec, output)
            self.assertEqual((output / "owned-by-user.txt").read_text(encoding="utf-8"), "preserve")

    def test_scaffold_is_complete_in_new_directory(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "project"
            written = scaffold(self.spec, output)
            self.assertGreaterEqual(len(written), 25)
            self.assertTrue((output / "BUILD_REPORT.md").is_file())
            self.assertTrue((output / "src/features/EXTENSIONS.md").is_file())
            self.assertTrue((output / "src/platform/OWNERSHIP.md").is_file())
            self.assertTrue((output / "database/platform/OWNERSHIP.md").is_file())
            self.assertFalse((output / "src/platform/auth/adapter.ts").read_text(encoding="utf-8").strip() == "")
            self.assertTrue((output / "src/app/records/[entity]/page.tsx").is_file())
            self.assertTrue((output / "src/app/records/[entity]/import/page.tsx").is_file())
            self.assertTrue((output / "src/app/records/[entity]/export/route.ts").is_file())
            self.assertTrue((output / "src/app/rules/page.tsx").is_file())
            self.assertTrue((output / "src/app/sign-in/[[...sign-in]]/page.tsx").is_file())
            self.assertTrue((output / "src/proxy.ts").is_file())
            self.assertTrue((output / "database/platform/120_clerk_authentication.sql").is_file())
            self.assertTrue((output / "src/lib/rules.ts").is_file())
            self.assertTrue((output / "src/app/views/[view]/page.tsx").is_file())
            self.assertTrue((output / "src/app/attachments/actions.ts").is_file())
            self.assertTrue((output / "src/app/attachments/[id]/route.ts").is_file())
            self.assertTrue((output / "src/app/record-operations/actions.ts").is_file())
            self.assertTrue((output / "src/lib/attachments.ts").is_file())
            self.assertTrue((output / "src/components/pagination.tsx").is_file())
            self.assertTrue((output / "src/components/bulk-record-table.tsx").is_file())
            self.assertTrue((output / "src/components/operational-kanban.tsx").is_file())
            self.assertTrue((output / "src/components/operational-calendar.tsx").is_file())
            self.assertTrue((output / "package.json").is_file())
            self.assertIn("uuid: 11.1.1", (output / "pnpm-workspace.yaml").read_text(encoding="utf-8"))

    def test_unknown_capability_is_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["roles"][0]["capabilities"] = ["manage_everything"]
        errors = validate_spec(spec)
        self.assertTrue(any("unknown capability" in error for error in errors))

    def test_capabilities_without_an_administrator_are_rejected(self) -> None:
        spec = copy.deepcopy(self.spec)
        for role in spec["roles"]:
            role["capabilities"] = ["view_audit"]
        errors = validate_spec(spec)
        self.assertTrue(any("manage_users" in error for error in errors))

    def test_declared_capabilities_reach_the_generated_matrix(self) -> None:
        capabilities = declared_capabilities(self.spec)
        self.assertIsNotNone(capabilities)
        self.assertIn("manage_users", capabilities["admin"])
        self.assertNotIn("manage_users", capabilities["technician"])
        compiled = compile_permissions(self.spec)
        self.assertIn("generatedCapabilities", compiled)
        self.assertIn("manage_users", compiled)

    def test_missing_capabilities_fall_back_and_are_reported_as_a_gate(self) -> None:
        spec = copy.deepcopy(self.spec)
        for role in spec["roles"]:
            role.pop("capabilities", None)
        self.assertEqual(validate_spec(spec), [])
        self.assertIsNone(declared_capabilities(spec))
        compiled = compile_permissions(spec)
        self.assertIn("generatedCapabilities", compiled)
        self.assertIn("null;", compiled)
        self.assertIn("no role declares it", compile_report(spec))

    def test_generated_sql_does_not_open_its_own_transaction(self) -> None:
        # El runner envuelve cada migracion junto con su registro en el ledger.
        sql = compile_sql(self.spec)
        self.assertNotIn("BEGIN;", sql)
        self.assertNotIn("COMMIT;", sql)

    def test_every_table_enables_row_level_security(self) -> None:
        # Sin RLS, una API de datos del proveedor (PostgREST en Supabase) deja las
        # tablas legibles con una clave que por diseno es publica.
        sql = compile_sql(self.spec)
        enabled = set(re.findall(r'ALTER TABLE "?([a-z_]+)"? ENABLE ROW LEVEL SECURITY;', sql))
        expected = {"app_role", "app_user", "app_audit_log", "app_import_batch", "app_attachment"}
        expected |= {entity["key"] for entity in self.spec["entities"]}
        self.assertEqual(expected - enabled, set())

    def test_trigger_function_pins_search_path(self) -> None:
        self.assertIn("SET search_path = pg_catalog, public", compile_sql(self.spec))

    def test_tags_field_is_an_indexed_array(self) -> None:
        # Un texto con comas no se puede consultar por contenido: el punto del tipo es
        # poder preguntar que registros llevan una etiqueta.
        sql = compile_sql(self.spec)
        self.assertIn('"etiquetas" text[]', sql)
        self.assertIn("DEFAULT '{}'::text[]", sql)
        self.assertIn("USING GIN", sql)
        self.assertIn('cardinality("etiquetas") <= 50', sql)

    def test_tags_with_options_are_restricted_to_them(self) -> None:
        self.assertIn("<@ ARRAY['electrico', 'mecanico', 'seguridad']::text[]", compile_sql(self.spec))

    def test_tags_options_when_declared_cannot_be_empty(self) -> None:
        spec = copy.deepcopy(self.spec)
        entidad = spec["entities"][0]
        campo = next(f for f in entidad["fields"] if f["key"] == "temas")
        campo["options"] = []
        self.assertTrue(any("options" in error for error in validate_spec(spec)))

    def test_tags_field_can_be_added_to_a_new_entity(self) -> None:
        spec = copy.deepcopy(self.spec)
        spec["entities"][0]["fields"].append({"key": "canales", "label": "Canales", "type": "tags"})
        self.assertEqual(validate_spec(spec), [])
        self.assertIn('"canales" text[]', compile_sql(spec))


if __name__ == "__main__":
    unittest.main()
