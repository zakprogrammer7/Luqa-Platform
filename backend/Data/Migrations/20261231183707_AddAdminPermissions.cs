using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LujProj.Data.Migrations
{
    [DbContext(typeof(LujProjDbContext))]
    [Migration("20261231183707_AddAdminPermissions")]
    public partial class AddAdminPermissions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsBase",
                table: "Admins",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string[]>(
                name: "Pages",
                table: "Admins",
                type: "text[]",
                nullable: false,
                defaultValue: new string[0]);

            // The first admin becomes the base admin.
            migrationBuilder.Sql("""UPDATE "Admins" SET "IsBase" = TRUE WHERE "Id" = (SELECT MIN("Id") FROM "Admins");""");

            migrationBuilder.CreateIndex(
                name: "IX_Admins_IsBase",
                table: "Admins",
                column: "IsBase",
                unique: true,
                filter: "\"IsBase\"");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Admins_IsBase",
                table: "Admins");

            migrationBuilder.DropColumn(
                name: "IsBase",
                table: "Admins");

            migrationBuilder.DropColumn(
                name: "Pages",
                table: "Admins");
        }
    }
}
