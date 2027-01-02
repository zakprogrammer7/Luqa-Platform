using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace LujProj.Data.Migrations;

[DbContext(typeof(LujProjDbContext))]
[Migration("20270102060000_AddStudentPortfolioDetails")]
public sealed class AddStudentPortfolioDetails : Migration
{
    private static readonly string[] Columns = ["GoogleDriveUrl", "Qualifications", "Experiences", "Courses"];

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        foreach (var column in Columns)
        {
            migrationBuilder.AddColumn<string>(name: column, table: "Students", type: "text", nullable: true);
        }
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        foreach (var column in Columns)
        {
            migrationBuilder.DropColumn(name: column, table: "Students");
        }
    }
}
