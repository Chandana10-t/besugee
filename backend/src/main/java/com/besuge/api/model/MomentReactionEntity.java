package com.besuge.api.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "moment_reactions",
    uniqueConstraints = {
        @UniqueConstraint(name = "uq_moment_reaction_user", columnNames = {"moment_id", "user_id"})
    }
)
public class MomentReactionEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "moment_id", nullable = false, foreignKey = @ForeignKey(name = "fk_mreact_moment"))
    private MomentEntity moment;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false, foreignKey = @ForeignKey(name = "fk_mreact_user"))
    private UserEntity user;

    @Column(nullable = false, length = 16)
    private String emoji;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    protected void onCreate() {
        createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public MomentEntity getMoment() { return moment; }
    public void setMoment(MomentEntity moment) { this.moment = moment; }
    public UserEntity getUser() { return user; }
    public void setUser(UserEntity user) { this.user = user; }
    public String getEmoji() { return emoji; }
    public void setEmoji(String emoji) { this.emoji = emoji; }
    public Instant getCreatedAt() { return createdAt; }
}
