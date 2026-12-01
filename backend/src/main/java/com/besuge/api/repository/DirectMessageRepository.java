package com.besuge.api.repository;

import com.besuge.api.model.DirectMessageEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface DirectMessageRepository extends JpaRepository<DirectMessageEntity, Long> {
    List<DirectMessageEntity> findByConversationKeyOrderByCreatedAtAsc(String conversationKey);

    @Query("SELECT m FROM DirectMessageEntity m WHERE m.sender.id = :userId OR m.recipient.id = :userId ORDER BY m.createdAt DESC")
    List<DirectMessageEntity> findRecentForUser(@Param("userId") Long userId);
}
