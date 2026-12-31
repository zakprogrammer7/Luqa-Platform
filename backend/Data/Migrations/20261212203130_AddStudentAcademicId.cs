using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LujProj.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddStudentAcademicId : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "AcademicId",
                table: "Students",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AcademicId",
                table: "Students");
        }
    }
}
