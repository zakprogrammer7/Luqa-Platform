using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace LujProj.Data.Migrations;

[DbContext(typeof(LujProjDbContext))]
[Migration("20270102060200_AddStudentWork")]
public sealed class AddStudentWork : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        UPDATE "Procedures" SET "Code" = 'article' WHERE "Name" = 'إنشاء مقالة' AND "Code" IS NULL;
        INSERT INTO "Procedures" ("Name", "Code") VALUES
            ('تدقيق ملفات الطالب', 'audit'),
            ('تنظيم الأدلة حسب المعايير', 'organize'),
            ('مراجعة ملف الإنجاز قبل التسليم', 'review'),
            ('تجهيز العرض التقديمي', 'presentation'),
            ('تسليم العمل للطالب', 'delivery'),
            ('متابعة الدفعات والرصيد', 'payments')
        ON CONFLICT ("Name") DO UPDATE SET "Code" = EXCLUDED."Code"
        WHERE "Procedures"."Code" IS NULL;

        CREATE TABLE "StudentWork" (
            "StudentId" integer NOT NULL REFERENCES "Students" ("Id") ON DELETE CASCADE,
            "ProcedureId" integer NOT NULL REFERENCES "Procedures" ("Id") ON DELETE CASCADE,
            "Data" jsonb NOT NULL,
            "Revision" integer NOT NULL,
            PRIMARY KEY ("StudentId", "ProcedureId")
        );
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        DROP TABLE "StudentWork";
        UPDATE "Procedures" SET "Code" = NULL
        WHERE "Code" IN ('article', 'audit', 'organize', 'review', 'presentation', 'delivery', 'payments');
        """);
}
