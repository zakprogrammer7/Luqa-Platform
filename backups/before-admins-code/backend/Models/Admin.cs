using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

/// <summary>Someone who can sign in to LUQA.</summary>
public sealed class Admin
{
    public int Id { get; set; }
    public required string Username { get; set; }

    /// <summary>A salted one-way hash, never the password itself.</summary>
    public required string Password { get; set; }
}

public sealed class SignInRequest
{
    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [Required, StringLength(256)]
    public string Password { get; init; } = string.Empty;
}

public sealed class CreateFirstAdminRequest
{
    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [Required, MinLength(8), StringLength(256)]
    public string Password { get; init; } = string.Empty;
}
