using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace LujProj.Data.Migrations;

[DbContext(typeof(LujProjDbContext))]
[Migration("20270102060100_AddDriveSettings")]
public sealed class AddDriveSettings : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        CREATE TABLE "DriveSettings" (
            "Id" integer PRIMARY KEY CHECK ("Id" = 1),
            "ApiKey" text NOT NULL
        );
        """);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropTable("DriveSettings");
}
