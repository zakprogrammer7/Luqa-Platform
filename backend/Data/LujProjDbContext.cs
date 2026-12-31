using LujProj.Models;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Data;

public sealed class LujProjDbContext(DbContextOptions<LujProjDbContext> options) : DbContext(options)
{
    public DbSet<Student> Students => Set<Student>();
    public DbSet<StudentFile> Files => Set<StudentFile>();
    public DbSet<StudentTask> Tasks => Set<StudentTask>();
    public DbSet<Procedure> Procedures => Set<Procedure>();
    public DbSet<Admin> Admins => Set<Admin>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Student>(entity =>
        {
            entity.HasIndex(student => student.Email).IsUnique();
            entity.HasIndex(student => student.Username).IsUnique();
            entity.Property(student => student.Balance).HasPrecision(12, 2);
            entity.HasMany(student => student.Files)
                .WithOne(file => file.Student)
                .HasForeignKey(file => file.StudentId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasMany(student => student.Tasks)
                .WithOne(task => task.Student)
                .HasForeignKey(task => task.StudentId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Procedure>(entity =>
        {
            entity.HasIndex(procedure => procedure.Name).IsUnique();
            entity.Property(procedure => procedure.Name).HasMaxLength(200);
            entity.Property(procedure => procedure.Code).HasMaxLength(50);
            entity.HasMany(procedure => procedure.Students)
                .WithMany(student => student.Procedures)
                .UsingEntity<Dictionary<string, object>>(
                    "StudentProcedures",
                    right => right.HasOne<Student>().WithMany().HasForeignKey("StudentId").OnDelete(DeleteBehavior.Cascade),
                    left => left.HasOne<Procedure>().WithMany().HasForeignKey("ProcedureId").OnDelete(DeleteBehavior.Cascade),
                    join => join.HasKey("StudentId", "ProcedureId"));
        });

        modelBuilder.Entity<Admin>(entity =>
        {
            entity.HasIndex(admin => admin.Username).IsUnique();
            entity.Property(admin => admin.Username).HasMaxLength(100);
            entity.Ignore(admin => admin.AllowedPages);
            // Only one admin can be the base admin.
            entity.HasIndex(admin => admin.IsBase).IsUnique().HasFilter("\"IsBase\"");
        });

        modelBuilder.Entity<StudentFile>(entity =>
        {
            entity.Property(file => file.FolderUrl).HasMaxLength(2048);
            entity.Property(file => file.DriveUrl).HasMaxLength(2048);
            entity.Property(file => file.Name).HasMaxLength(300);
        });

        modelBuilder.Entity<StudentTask>(entity =>
        {
            entity.Property(task => task.Price).HasPrecision(12, 2);
            entity.Property(task => task.Type).HasMaxLength(200);
        });
    }
}
